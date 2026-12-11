import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

import { executeActionV2 } from '../plays/action-engine-v2.js';
import { createInitialPlayDataV2 } from '../plays/play-engine-v2.js';
import { buildPlayViewV2 } from '../plays/play-view-builder-v2.js';
import { loadScenarioV2 } from '../plays/scenario-loader-v2.js';
import { evaluateConditions } from '../plays/state-engine-v2.js';
import type { ActionEvaluationContextV2, ConditionV2, ScenarioV2 } from '../plays/types/scenario-v2.js';
import { reviewVersion } from './absence-migration.js';
import { alarmApproach, verifyAbsencePair } from './absence-parity.js';
import { any, areExclusive } from './absence-partition.js';
import type { ActionIdMapping } from './absence-transforms.js';
import { compileScenario } from './compiler.js';

const source = new URL('../../scenario-sources/absence/', import.meta.url);
const flag = (key: string, value = true): ConditionV2 => ({ path: `player.${key}`, op: 'EQ', value });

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

describe('전체 부재중 작성 원본', () => {
    let original: ScenarioV2;
    let candidate: ScenarioV2;
    let mappings: ActionIdMapping[];

    beforeAll(async () => {
        const [baseline, compiled, mapping] = await Promise.all([
            loadScenarioV2('absence_01'), compileScenario(fileURLToPath(new URL('manifest.yaml', source))),
            readFile(new URL('action-id-map.json', source), 'utf8'),
        ]);
        original = baseline;
        candidate = compiled.scenario;
        mappings = JSON.parse(mapping);
    }, 30000);

    it('작성 원본을 독립적으로 컴파일하고 실제 장면, 문구, 결과, 시간, 이력과 엔딩을 비교한다', () => {
        expect(candidate.version).toBe(reviewVersion);
        expect(candidate.scenes.map(({ id }) => id)).toEqual(original.scenes.map(({ id }) => id));
        expect(candidate.endings.map(({ id }) => id)).toEqual(original.endings.map(({ id }) => id));
        expect(candidate.autoTrack).toEqual({ endMinutePath: 'player.minute', fromScenePath: 'player.previousScene' });
        expect(candidate.timeline?.find(({ eventId }) => eventId === 'alarm')?.narration?.text).toBe('경보음이 들리기 시작한다.');
        expect(mappings.length).toBeGreaterThan(240);
        const result = verifyAbsencePair(original, candidate, mappings, [], { states: 0, depth: 0, seeds: 48, targetProbes: 0 });
        expect(result.completed).toBe(48);
        expect(result.coverage.endings.checked).toEqual(['E_COLLAPSE', 'E_EARLY', 'E_EXIT', 'E_INJURY', 'E_RESCUED', 'E_REUNION']);
    }, 30000);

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
        for (const { original: id, candidate: mapped, startMinute } of waits) {
            // The legacy timeline has no event in the open interval between 34 and 37.
            const play = structuredClone(reached);
            play.storyTimeMinutes = startMinute;
            play.scenarioState.player.minute = startMinute;
            const before = executeActionV2(play, original, id);
            const after = executeActionV2({ ...play, scenarioVersion: candidate.version }, candidate, mapped);
            expect(after.resultText).toBe(before.resultText);
            expect(after.resultText).toBe('경보음이 들리기 시작한다.');
            expect(after.playData.storyTimeMinutes).toBe(37);
            expect(after.playData.scenarioState).toEqual(before.playData.scenarioState);
            expect(after.playData.timelineProgress).toEqual(before.playData.timelineProgress);
        }
        const boundary = structuredClone(reached);
        boundary.storyTimeMinutes = 37;
        boundary.scenarioState.player.minute = 37;
        expect(buildPlayViewV2({ ...boundary, scenarioVersion: candidate.version }, candidate).actions
            .find(({ id }) => id === waits[0].candidate)?.available).toBe(false);
    });
});
