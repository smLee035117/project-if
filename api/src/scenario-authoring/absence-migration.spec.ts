import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

import { executeActionV2, selectOutcome } from '../plays/action-engine-v2.js';
import { createInitialPlayDataV2 } from '../plays/play-engine-v2.js';
import { buildPlayViewV2, resolveEndingDescription, resolveSceneDescription } from '../plays/play-view-builder-v2.js';
import { validateScenarioV2 } from '../plays/scenario-validator-v2.js';
import { applyOutcomeEffects, evaluateConditions } from '../plays/state-engine-v2.js';
import type { ScenarioState, StateValue } from '../plays/types/play-v2.js';
import type { ActionEvaluationContextV2, ConditionV2, OutcomeV2, ScenarioV2 } from '../plays/types/scenario-v2.js';
import { baselineSha256, baselineVersion, candidateVersion } from './absence-migration.js';
import { alarmApproach, verifyAbsencePair } from './absence-parity.js';
import { any, areExclusive } from './absence-partition.js';
import { automateTracking, composeParagraphs, computeDurations, factorEffects, groupBy, narrateObservedAlarm,
    type ActionIdMapping } from './absence-transforms.js';
import { compileScenario } from './compiler.js';
import { importScenario } from './importer.js';

const legacyPath = fileURLToPath(new URL('../../../data/absence_01.json', import.meta.url));
const flag = (key: string, value = true): ConditionV2 => ({ path: `player.${key}`, op: 'EQ', value });

type Snapshot = 'start' | 'end';
type Axis = { values: Set<StateValue>; apply: (context: ActionEvaluationContextV2, value: StateValue) => void };

// A finite partition of literal comparisons. An unsupported operand or oversized domain fails the review test.
function* reviewContexts(initial: ScenarioState, inputs: { conditions: ConditionV2[]; at: Snapshot }[]) {
    const axes = new Map<string, Axis>();
    function add(key: string, value: StateValue, apply: Axis['apply'], base?: StateValue) {
        let axis = axes.get(key);
        if (!axis) { axis = { values: new Set(base === undefined ? [] : [base]), apply }; axes.set(key, axis); }
        axis.values.add(value);
    }
    function collect(condition: ConditionV2, at: Snapshot): void {
        if (condition.op === 'AND' || condition.op === 'OR') { condition.conditions.forEach((child) => collect(child, at)); return; }
        if (condition.op === 'NOT') { collect(condition.condition, at); return; }
        if (!('left' in condition) && !('path' in condition)) throw new Error('Unsupported review condition');
        const value = condition.value;
        if (typeof value === 'object') throw new Error('Reference comparisons require their own review domain');
        const reference = 'left' in condition ? condition.left : undefined;
        const moment = reference ? (reference.at === 'ACTION_START' ? 'start' : 'end') : at;
        const stateKey = moment === 'start' ? 'startState' : 'endState';
        if (reference?.kind === 'TIME') {
            const timeKey = moment === 'start' ? 'startMinute' : 'endMinute';
            add(timeKey, value, (context, sample) => { context[timeKey] = Number(sample); });
            return;
        }
        const path = 'path' in condition ? condition.path : reference?.path;
        if (condition.op === 'INCLUDES' && path === 'knowledge.knownFacts' && typeof value === 'string') {
            add(`${moment}:${path}:${value}`, true, (context, sample) => {
                const facts = context[stateKey].knowledge.knownFacts.filter((fact) => fact !== value);
                context[stateKey].knowledge.knownFacts = sample ? [...facts, value] : facts;
            });
            return;
        }
        const [section, field] = path?.split('.') ?? [];
        if ((section !== 'world' && section !== 'player') || !field) throw new Error(`Unsupported review state path ${path}`);
        add(`${moment}:${path}`, value, (context, sample) => { context[stateKey][section][field] = sample; }, initial[section][field]);
    }
    for (const { conditions, at } of inputs) for (const condition of conditions) collect(condition, at);
    const variables = [...axes.values()];
    const domains = variables.map(({ values }): StateValue[] => {
        const literals = [...values];
        if (literals.every((entry) => typeof entry === 'boolean')) return [false, true];
        if (literals.every((entry) => typeof entry === 'number')) {
            const ordered = [...literals].sort((a, b) => a - b);
            const samples = new Set(ordered.flatMap((entry) => [entry - 0.25, entry, entry + 0.25]));
            for (let index = 1; index < ordered.length; index++) {
                const low = ordered[index - 1]; const high = ordered[index];
                if (![...samples].some((sample) => sample > low && sample < high)) samples.add((low + high) / 2);
            }
            return [...samples];
        }
        ok(literals.every((entry) => typeof entry === 'string' && entry !== '__other__'), 'Invalid literal review domain');
        return [...literals, '__other__'];
    });
    const total = domains.reduce((count, domain) => count * domain.length, 1);
    ok(total <= 200_000, `Review needs ${total} combinations; increase coverage explicitly`);
    const copyState = () => ({ player: { ...initial.player }, world: { ...initial.world },
        knowledge: { knownFacts: [...initial.knowledge.knownFacts] } });
    for (let index = 0; index < total; index++) {
        const context = { startState: copyState(), endState: copyState(), startMinute: 0, endMinute: 0 };
        let remaining = index;
        for (const [position, { apply }] of variables.entries()) {
            const domain = domains[position];
            apply(context, domain[remaining % domain.length]);
            remaining = Math.floor(remaining / domain.length);
        }
        if (!axes.has('startMinute')) context.startMinute = Number(context.startState.player.minute);
        if (!axes.has('endMinute')) context.endMinute = context.startMinute;
        yield context;
    }
}

function selectedResult(outcomes: OutcomeV2[], context: ActionEvaluationContextV2) {
    let outcome: OutcomeV2;
    try {
        outcome = selectOutcome(context.endState, outcomes, context);
    } catch (error) {
        if (error instanceof Error && error.message === '잘못된 진행입니다.') return null;
        throw error;
    }
    return { text: outcome.resultText, transition: outcome.transition, narrateEvents: outcome.narrateEvents,
        state: applyOutcomeEffects(context, outcome.effects) };
}

it('조건 판별은 상호 배타성을 증명할 때만 결합하고, 겹침은 구분한다', () => {
    const active = flag('a');
    const before: ConditionV2 = { left: { kind: 'TIME', at: 'ACTION_END' }, op: 'LT', value: 34 };
    const after: ConditionV2 = { left: { kind: 'TIME', at: 'ACTION_END' }, op: 'GTE', value: 34 };
    const alternatives = [[active, before], [active, after], [flag('a', false), flag('b')]];
    expect(areExclusive(alternatives)).toBe(true);
    expect(areExclusive([[active], [flag('b')]])).toBe(false);
    const lowered = any(alternatives);
    for (const a of [false, true]) for (const b of [false, true]) for (const minute of [33.75, 34, 34.25]) {
        const state = { player: { a, b }, world: {}, knowledge: { knownFacts: [] } };
        const context: ActionEvaluationContextV2 = { startState: state, endState: state, startMinute: minute, endMinute: minute };
        expect(evaluateConditions(state, lowered, context)).toBe(alternatives.some((row) => evaluateConditions(state, row, context)));
    }
});

describe('고정된 부재중 이관 기준의 회귀', () => {
    let original: ScenarioV2;
    let paragraphs: ScenarioV2;
    let effects: ScenarioV2;
    let durations: ScenarioV2;
    let candidate: ScenarioV2;
    let mappings: ActionIdMapping[];

    beforeAll(async () => {
        const raw = await readFile(legacyPath);
        equal(createHash('sha256').update(raw).digest('hex'), baselineSha256);
        const parsed: unknown = JSON.parse(raw.toString('utf8'));
        validateScenarioV2(parsed);
        equal(parsed.version, baselineVersion);
        const temp = await mkdtemp(join(tmpdir(), 'phase6-legacy-'));
        try {
            const imported = await importScenario(legacyPath, join(temp, 'source'));
            const recompiled = await compileScenario(imported.manifestPath);
            deepStrictEqual(JSON.parse(recompiled.json), parsed);
            original = recompiled.scenario;
        } finally {
            await rm(temp, { recursive: true, force: true });
        }
        paragraphs = composeParagraphs(original);
        effects = factorEffects(paragraphs);
        ({ scenario: durations, mappings } = computeDurations(effects));
        candidate = { ...narrateObservedAlarm(automateTracking(durations), mappings), version: candidateVersion };
        validateScenarioV2(candidate);
    }, 90000);

    it('이관 기준에서 실제 장면, 문구, 결과, 시간, 이력과 엔딩을 비교한다', () => {
        expect(candidate.version).toBe(candidateVersion);
        expect(candidate.scenes.map(({ id }) => id)).toEqual(original.scenes.map(({ id }) => id));
        expect(candidate.endings.map(({ id }) => id)).toEqual(original.endings.map(({ id }) => id));
        expect(candidate.autoTrack).toEqual({ endMinutePath: 'player.minute', fromScenePath: 'player.previousScene' });
        expect(candidate.timeline?.find(({ eventId }) => eventId === 'alarm')?.narration?.text).toBe('경보음이 들리기 시작한다.');
        expect(mappings.length).toBeGreaterThan(240);
        const result = verifyAbsencePair(original, candidate, mappings, [], { states: 0, depth: 0, seeds: 48, targetProbes: 0 });
        expect(result.completed).toBe(48);
        expect(result.coverage.endings.checked).toEqual(['E_COLLAPSE', 'E_EARLY', 'E_EXIT', 'E_INJURY', 'E_RESCUED', 'E_REUNION']);
    }, 30000);

    it('변환한 장면과 엔딩의 문단을 유한 상태 조합에서 정확히 비교한다', () => {
        let count = 0;
        for (const before of original.scenes) {
            const after = paragraphs.scenes.find(({ id }) => id === before.id)!;
            if (!after.fragments || !before.narratives) continue;
            const inputs = [...before.narratives, ...after.fragments].map(({ when }) => ({ conditions: when, at: 'end' as const }));
            for (const { endState } of reviewContexts(original.initialState, inputs)) {
                equal(resolveSceneDescription(after, endState), resolveSceneDescription(before, endState), before.id);
                count++;
            }
        }
        for (const before of original.endings) {
            const after = paragraphs.endings.find(({ id }) => id === before.id)!;
            if (!after.fragments || !before.narratives) continue;
            const inputs = [...before.narratives, ...after.fragments].map(({ when }) => ({ conditions: when, at: 'end' as const }));
            for (const { endState } of reviewContexts(original.initialState, inputs)) {
                equal(resolveEndingDescription(after, endState), resolveEndingDescription(before, endState), before.id);
                count++;
            }
        }
        expect(count).toBe(1348);
    });

    it('결과 선택과 효과를 비교하고 M1의 768개 오류 사례를 보존한다', () => {
        let cases = 0;
        let explainErrors = 0;
        let explainCases = 0;
        let rejectedByBoth = 0;
        for (const [sceneIndex, scene] of paragraphs.scenes.entries()) for (const [actionIndex, before] of scene.actions.entries()) {
            const after = effects.scenes[sceneIndex].actions[actionIndex];
            if (isDeepStrictEqual(before.outcomes, after.outcomes)) continue;
            const inputs = [...before.outcomes, ...after.outcomes].flatMap(({ when, effects }) => [when, ...effects.flatMap((effect) =>
                effect.when ? [effect.when] : [])]).map((conditions) => ({ conditions, at: 'end' as const }));
            for (const context of reviewContexts(original.initialState, inputs)) {
                const legacy = selectedResult(before.outcomes, context);
                const migrated = selectedResult(after.outcomes, context);
                const actionPath = `${scene.id}/${before.id}`;
                if (!isDeepStrictEqual(migrated, legacy)) deepStrictEqual(migrated, legacy, `${actionPath}: ${JSON.stringify(context)}`);
                cases++;
                if (legacy === null) rejectedByBoth++;
                if (actionPath === 'extra_leave_talk/explain_fire') {
                    explainCases++;
                    if (legacy === null) explainErrors++;
                }
            }
        }
        expect(cases).toBeGreaterThanOrEqual(120564);
        expect(explainCases).toBe(4608);
        expect(explainErrors).toBe(768);
        console.info(`Absence review: ${cases} outcome assignments, ${rejectedByBoth} selection errors on both sides, ${explainErrors} in M1`);
    }, 120000);

    it('동적 목표, 노출 순서와 player.minute 불변식을 검증한다', () => {
        expect(original.initialState.player.minute).toBe(0);
        expect([...(original.timeline ?? []), ...(original.timeEvents ?? [])]
            .flatMap(({ effects }) => effects).some(({ path }) => path === 'player.minute')).toBe(false);
        for (const scene of original.scenes) for (const action of scene.actions) for (const outcome of action.outcomes) {
            deepStrictEqual(outcome.effects.filter(({ path }) => path === 'player.minute'),
                [{ type: 'SET_FROM', path: 'player.minute', from: { kind: 'TIME', at: 'ACTION_END' } }]);
        }
        let count = 0;
        for (const rows of groupBy(mappings, ({ sceneId, candidate }) => `${sceneId}/${candidate}`).values()) {
            const [{ sceneId, candidate }] = rows;
            const previous = effects.scenes.find(({ id }) => id === sceneId)!;
            const next = durations.scenes.find(({ id }) => id === sceneId)!;
            const legacy = rows.map(({ original }) => previous.actions.find(({ id }) => id === original)!);
            const replacement = next.actions.find(({ id }) => id === candidate)!;
            for (const action of legacy) deepStrictEqual([action.text, action.outcomes], [replacement.text, replacement.outcomes]);
            const targets = replacement.duration!.targets;
            const inputs = [...legacy, replacement, ...targets].map(({ when }) => ({ conditions: when, at: 'start' as const }));
            for (const context of reviewContexts(original.initialState, inputs)) {
                const minute = Number(context.startState.player.minute);
                const start = { ...context, startMinute: minute, endMinute: minute, endState: context.startState };
                const before = legacy.filter(({ when }) => evaluateConditions(start.startState, when, start));
                const available = evaluateConditions(start.startState, replacement.when, start);
                equal(available, before.length === 1, `${sceneId}/${candidate} @${minute}`);
                ok(before.length <= 1);
                if (available) {
                    const selected = targets.filter(({ when }) => evaluateConditions(start.startState, when, start));
                    equal(selected.length, 1);
                    equal(selected[0].minute, minute + before[0].durationMinutes!);
                    ok(Number(selected[0].minute) > minute);
                }
                count++;
            }
        }
        expect(count).toBeGreaterThanOrEqual(1022);
        for (const before of original.scenes) {
            const ids = new Map(mappings.filter(({ sceneId }) => sceneId === before.id).map(({ original, candidate }) => [original, candidate]));
            const mapped = before.actions.map(({ id }) => ids.get(id) ?? id);
            deepStrictEqual(candidate.scenes.find(({ id }) => id === before.id)!.actions.map(({ id }) => id),
                mapped.filter((id, index) => index === 0 || id !== mapped[index - 1]));
        }
    });

    it('기존 저장 버전은 운영 시나리오로 이어가며 후보 버전으로 조용히 전환되지 않는다', () => {
        const start = createInitialPlayDataV2(original, 1, 1);
        const started = executeActionV2(start, original, 'stairs').playData;
        const persisted = JSON.parse(JSON.stringify(started)) as typeof started;
        const nextId = buildPlayViewV2(persisted, original).actions.find(({ available }) => available)?.id;
        expect(nextId).toBeDefined();
        expect(executeActionV2(persisted, original, nextId!).playData.scenarioVersion).toBe(original.version);
        expect(() => buildPlayViewV2(persisted, candidate)).toThrow();
        expect(() => executeActionV2(persisted, candidate, nextId!)).toThrow();
    });

    it('공용홀에서 37분에 도달하는 기존 12개 행동의 경계와 정확한 경보 문장을 유지한다', () => {
        const reached = alarmApproach.reduce((play, key) => {
            const choices = buildPlayViewV2(play, original).actions.filter(({ id, available }) =>
                available && (id === key || id.startsWith(`${key}_`)));
            expect(choices).toHaveLength(1);
            return executeActionV2(play, original, choices[0].id).playData;
        }, createInitialPlayDataV2(original, 1, 1));
        expect(reached).toMatchObject({ currentStageId: 'solo_hall', storyTimeMinutes: 34, scenarioState: { world: { alarm: false } } });
        const waits = mappings.filter(({ sceneId, targetMinute }) => sceneId === 'solo_hall' && targetMinute === 37);
        expect(waits).toHaveLength(12);
        let compared = 0;
        for (const { original: id, candidate: mapped, startMinute } of waits) {
            // The legacy timeline has no event in the open interval between 34 and 37.
            for (let bits = 0; bits < 16; bits++) {
                const play = structuredClone(reached);
                play.storyTimeMinutes = startMinute;
                play.scenarioState.player.minute = startMinute;
                play.scenarioState.world.visitor = Boolean(bits & 1);
                for (const [bit, key] of ['witnessAsked', 'witnessArrivalSeen', 'locationHeard'].entries()) {
                    play.scenarioState.player[key] = Boolean(bits & (2 << bit));
                }
                const before = executeActionV2(play, original, id);
                const after = executeActionV2({ ...play, scenarioVersion: candidate.version }, candidate, mapped);
                equal(after.resultText, before.resultText);
                equal(after.resultText, '경보음이 들리기 시작한다.');
                equal(after.playData.storyTimeMinutes, 37);
                equal(after.playData.currentStageId, before.playData.currentStageId);
                deepStrictEqual(after.playData.scenarioState, before.playData.scenarioState);
                deepStrictEqual(after.playData.timelineProgress, before.playData.timelineProgress);
                compared++;
            }
        }
        expect(compared).toBe(192);
        const boundary = structuredClone(reached);
        boundary.storyTimeMinutes = 37;
        boundary.scenarioState.player.minute = 37;
        expect(buildPlayViewV2({ ...boundary, scenarioVersion: candidate.version }, candidate).actions
            .find(({ id }) => id === waits[0].candidate)?.available).toBe(false);

        const alarmText = '경보음이 들리기 시작한다.';
        const duplicate = { ...candidate, scenes: candidate.scenes.map((scene) => scene.id !== 'solo_alarm' ? scene : {
            id: scene.id, location: scene.location, actions: scene.actions, description: `${scene.description}\n\n${alarmText}`,
        }) };
        const suppressed = executeActionV2({ ...reached, scenarioVersion: candidate.version }, duplicate, waits[0].candidate);
        expect(suppressed.resultText).toBe('');
        expect(suppressed.playData.actionHistory?.at(-1)?.resultText).toBe('');
        expect(buildPlayViewV2(suppressed.playData, duplicate).sceneDescription.split(alarmText)).toHaveLength(2);
    });
});
