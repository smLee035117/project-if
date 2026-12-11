import { deepStrictEqual, ok } from 'node:assert/strict';

import { explainFireOutcomes, normalExitAskOutcomes } from '../plays/test-fixtures/absence-conditional-effects-v2.js';
import type {
    ActionV2, AutoTrackV2, ConditionV2, NarrativeFragmentV2, NarrativeV2, OutcomeEffectV2, OutcomeV2, ScenarioV2,
} from '../plays/types/scenario-v2.js';
import { all, any, areExclusive } from './absence-partition.js';

const tracking = { endMinutePath: 'player.minute', fromScenePath: 'player.previousScene' } as const satisfies AutoTrackV2;
const tracked = (effect: OutcomeEffectV2) => effect.path === tracking.endMinutePath || effect.path === tracking.fromScenePath;

export function groupBy<T, K>(values: Iterable<T>, keyOf: (value: T) => K): Map<K, T[]> {
    const groups = new Map<K, T[]>();
    for (const value of values) {
        const key = keyOf(value);
        const group = groups.get(key);
        if (group) group.push(value);
        else groups.set(key, [value]);
    }
    return groups;
}

function visible(condition: ConditionV2): boolean {
    if (condition.op === 'AND' || condition.op === 'OR') return condition.conditions.every(visible);
    if (condition.op === 'NOT') return visible(condition.condition);
    return 'path' in condition && !condition.path.startsWith('world.');
}

function fragments(rows: NarrativeV2[]): NarrativeFragmentV2[] | undefined {
    const guards = rows.map(({ when }) => when);
    if (!guards.every((guard) => guard.every(visible)) || !areExclusive(guards)) return undefined;
    const byPosition: { text: string; when: ConditionV2[] }[][] = [];
    for (const { when, text } of rows) {
        const paragraphs = text.split('\n\n');
        const segments = paragraphs.every((paragraph) => paragraph.trim()) ? paragraphs : [text];
        for (const [index, segment] of segments.entries()) {
            (byPosition[index] ??= []).push({ text: segment, when });
        }
    }
    return byPosition.flatMap((entries) => [...groupBy(entries, ({ text }) => text)]
        .map(([text, sameText]) => ({ text, when: any(sameText.map(({ when }) => when)) })));
}

export function composeParagraphs(scenario: ScenarioV2): ScenarioV2 {
    return {
        ...scenario,
        scenes: scenario.scenes.map((scene) => {
            if (!scene.narratives) return scene;
            const composed = fragments(scene.narratives);
            if (!composed) return scene;
            const { id, location, actions } = scene;
            return { id, location, actions, fragments: composed };
        }),
        endings: scenario.endings.map((ending) => {
            if (!ending.narratives) return ending;
            const composed = fragments(ending.narratives);
            if (!composed) return ending;
            const { narratives: _legacy, ...base } = ending;
            return { ...base, fragments: composed };
        }),
    };
}

function factorGroup(rows: OutcomeV2[]): OutcomeV2[] {
    if (rows.length === 1 || !areExclusive(rows.map(({ when }) => when))) return rows;
    // Tracking writes target separate fields. SET_FROM reads the immutable action snapshots.
    const recording = rows[0].effects.filter(tracked);
    if (rows.some(({ effects }) => JSON.stringify(effects.filter(tracked)) !== JSON.stringify(recording))) return rows;
    const byPosition: { entry: OutcomeEffectV2; when: ConditionV2[] }[][] = [];
    for (const { when, effects } of rows) {
        for (const [index, entry] of effects.filter((effect) => !tracked(effect)).entries()) (byPosition[index] ??= []).push({ entry, when });
    }
    const effects = byPosition.flatMap((entries) => [...groupBy(entries, ({ entry }) => JSON.stringify(entry))].map(([, uses]) => {
        const [{ entry }] = uses;
        if (uses.length === rows.length) return entry;
        const included = new Set(uses.map(({ when }) => when));
        const positive = any([...included]);
        const negative: ConditionV2[] = [{ op: 'NOT', condition: all(any(rows.filter(({ when }) => !included.has(when)).map(({ when }) => when))) }];
        const guard = JSON.stringify(positive).length <= JSON.stringify(negative).length ? positive : negative;
        return { ...entry, when: [...guard, ...(entry.when ?? [])] };
    }));
    const factored = [{ ...rows[0], when: any(rows.map(({ when }) => when)), effects: [...effects, ...recording] }];
    return JSON.stringify(factored, null, 2).length < JSON.stringify(rows, null, 2).length ? factored : rows;
}

export function factorEffects(scenario: ScenarioV2): ScenarioV2 {
    const proven = new Map([['extra_leave_talk/explain_fire', explainFireOutcomes], ['normal_exit/ask', normalExitAskOutcomes]]);
    return { ...scenario, scenes: scenario.scenes.map((scene) => ({ ...scene, actions: scene.actions.map((action) => {
        const handoff = proven.get(`${scene.id}/${action.id}`);
        const outcomes = handoff ?? [...groupBy(action.outcomes, ({ resultText, transition, narrateEvents }) =>
            JSON.stringify([resultText, transition, narrateEvents]))].flatMap(([, rows]) => factorGroup(rows));
        return { ...action, outcomes };
    }) })) };
}

export type ActionIdMapping = { sceneId: string; original: string; candidate: string; startMinute: number; targetMinute: number };

function fixedStart(action: ActionV2): number | undefined {
    const conditions = action.when.flatMap(function conjunction(node): ConditionV2[] {
        return node.op === 'AND' ? node.conditions.flatMap(conjunction) : [node];
    });
    for (const condition of conditions) {
        if ('path' in condition && condition.path === 'player.minute' && condition.op === 'EQ' && typeof condition.value === 'number') {
            return condition.value;
        }
    }
    return undefined;
}

function timeFamily(action: ActionV2): string | undefined {
    return action.durationMinutes && fixedStart(action) !== undefined ? /^(.*)_\d+(?:_\d+)?$/.exec(action.id.replace(/_([01])_(\d+)$/, '_$2'))?.[1] : undefined;
}

export function computeDurations(scenario: ScenarioV2): { scenario: ScenarioV2; mappings: ActionIdMapping[] } {
    const mappings: ActionIdMapping[] = [];
    const scenes = scenario.scenes.map((scene) => {
        const actions: ActionV2[] = [];
        const ids = new Set(scene.actions.map(({ id }) => id));
        for (let index = 0; index < scene.actions.length;) {
            const first = scene.actions[index];
            const family = timeFamily(first);
            if (!family) { actions.push(first); index++; continue; }
            const fingerprint = JSON.stringify(first.outcomes);
            let end = index + 1;
            while (end < scene.actions.length) {
                const next = scene.actions[end];
                if (timeFamily(next) !== family || next.text !== first.text || JSON.stringify(next.outcomes) !== fingerprint) break;
                end++;
            }
            const run = scene.actions.slice(index, end);
            index = end;
            if (run.length < 2 || !areExclusive(run.map(({ when }) => when))) { actions.push(...run); continue; }
            const periods = run.map((action) => {
                const startMinute = fixedStart(action)!;
                return { action, startMinute, targetMinute: startMinute + action.durationMinutes! };
            });
            const targets = [...groupBy(periods, ({ targetMinute }) => targetMinute)].map(([minute, rows]) => ({
                minute, when: any(rows.map(({ action }) => action.when)),
            }));
            const id = ids.has(family) ? `${family}_from_${periods[0].startMinute.toString().replace('.', '_')}` : family;
            ok(!ids.has(id), `Duplicate mapped action ${scene.id}/${id}`);
            ids.add(id);
            actions.push({ id, text: first.text, when: any(targets.map(({ when }) => when)),
                duration: { kind: 'UNTIL', targets }, outcomes: first.outcomes });
            mappings.push(...periods.map(({ action, startMinute, targetMinute }) => ({
                sceneId: scene.id, original: action.id, candidate: id, startMinute, targetMinute,
            })));
        }
        return { ...scene, actions };
    });
    return { scenario: { ...scenario, scenes }, mappings };
}

export function automateTracking(scenario: ScenarioV2): ScenarioV2 {
    const scenes = scenario.scenes.map((scene) => ({ ...scene, actions: scene.actions.map((action) => ({
        ...action, outcomes: action.outcomes.map((outcome) => {
            const expected: OutcomeEffectV2[] = [{ type: 'SET_FROM', path: tracking.endMinutePath, from: { kind: 'TIME', at: 'ACTION_END' } }];
            if (outcome.transition.type !== 'END') expected.push({ type: 'SET', path: tracking.fromScenePath, value: scene.id });
            const actual = outcome.effects.filter(tracked).map(({ when, ...effect }) => when?.length ? { ...effect, when } : effect);
            deepStrictEqual(actual, expected, `${scene.id}/${action.id} automatic tracking`);
            return { ...outcome, effects: outcome.effects.filter((effect) => !tracked(effect)) };
        }),
    })) }));
    return { ...scenario, scenes, autoTrack: tracking };
}

const alarmText = '경보음이 들리기 시작한다.';

export function narrateObservedAlarm(scenario: ScenarioV2, mappings: ActionIdMapping[]): ScenarioV2 {
    const affected = new Set(mappings.filter(({ sceneId, original, targetMinute }) =>
        sceneId === 'solo_hall' && original.startsWith('wait_until_') && targetMinute === 37).map(({ candidate }) => candidate));
    ok(affected.size, 'The 34–37 minute hall waits need an action mapping');
    const timeline = scenario.timeline?.map((event) => event.eventId === 'alarm' ? { ...event, narration: {
        text: alarmText, when: [{ path: 'player.location', op: 'EQ', value: '2층 · 공용홀' } as const],
    } } : event);
    const scenes = scenario.scenes.map((scene) => scene.id === 'solo_hall' ? { ...scene, actions: scene.actions.map((action): ActionV2 =>
        affected.has(action.id) ? { ...action, outcomes: action.outcomes.map((outcome): OutcomeV2 =>
            outcome.resultText === alarmText ? { ...outcome, resultText: '', narrateEvents: ['alarm'] } : outcome) } : action) } : scene);
    return { ...scenario, scenes, timeline };
}
