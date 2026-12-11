import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { executeActionV2 } from '../plays/action-engine-v2.js';
import { createInitialPlayDataV2 } from '../plays/play-engine-v2.js';
import { buildPlayViewV2 } from '../plays/play-view-builder-v2.js';
import { validateScenarioV2 } from '../plays/scenario-validator-v2.js';
import { advanceTimeV2, buildScheduledTimeEventsV2 } from '../plays/time-engine-v2.js';
import type { ActionHistoryEntryV2, PlayDataV2 } from '../plays/types/play-v2.js';
import type { PlayViewV2 } from '../plays/types/play-view-v2.js';
import type { ScenarioV2 } from '../plays/types/scenario-v2.js';
import type { ActionIdMapping } from './absence-transforms.js';

export const alarmApproach = ['lift', 'watch', 'tell_door', 'yes', 'solo', 'both', 'listen', 'investigate', 'staff',
    'bath_continue', 'skip', 'tell', 'solo_check', 'wait', 'wait', 'wait'];

const routes = [
    { name: 'regular-session boundary', actions: ['stairs', 'enter', 'no', 'solo', 'stay_until_0_10', 'ask'] },
    { name: 'observed alarm at minute 37', actions: [...alarmApproach, 'wait_until_136', 'back'] },
    { name: 'early exit', ending: 'E_EARLY', actions: ['stairs', 'enter', 'no', 'solo', 'stay', 'follow', 'south', 'exit', 'go'] },
    { name: 'exit with another guest reported', ending: 'E_EXIT', actions: ['stairs', 'enter', 'yes', 'sing', 'stay_until_1_38',
        'leave', 'split', 'follow', 'exit', 'report_person', 'go'] },
    { name: 'reunion', ending: 'E_REUNION', actions: ['lift', 'watch', 'leave', 'yes', 'solo', 'stay_until_1_38',
        'leave', 'split', 'warn', 'exit', 'find', 'leave'] },
    { name: 'injury', ending: 'E_INJURY', actions: ['stairs', 'enter', 'yes', 'solo', 'stay', 'wait', 'wait', 'leave', 'south', 'risk', 'retreat', 'call'] },
    { name: 'shelter rescue', ending: 'E_RESCUED', actions: ['stairs', 'watch', 'tell_door', 'yes', 'sing', 'drink', 'song_until_1_31',
        'leave', 'split', 'help', 'return', 'lift', 'stairs', 'back', 'north', 'retreat', 'ask_shelter', 'near',
        'phone', 'relay', 'wait', 'wait', 'respond'] },
    { name: 'collapse', ending: 'E_COLLAPSE', actions: ['lift', 'watch', 'leave', 'yes', 'sing', 'stay_until_1_38', 'wait', 'check',
        'refund', 'record', 'north', 'try', 'south', 'risk', 'continue'] },
];

type Pair = { old: PlayDataV2; next: PlayDataV2; available: PlayViewV2['actions'] };
type Limits = { states: number; depth: number; seeds: number; targetProbes: number };
const token = (...parts: (string | number)[]) => JSON.stringify(parts);

function stateKey(play: PlayDataV2): string {
    return JSON.stringify([play.currentStageId, play.state, play.endingId, play.storyTimeMinutes, play.scenarioState, play.timelineProgress]);
}

function eventTrace(play: PlayDataV2, scenario: ScenarioV2, endMinute: number) {
    if (endMinute === play.storyTimeMinutes) return undefined;
    const events = [...(scenario.timeEvents ?? []), ...buildScheduledTimeEventsV2(scenario.timeline ?? [], play.timelineProgress)];
    if (!events.some(({ atMinute }) => atMinute > play.storyTimeMinutes && atMinute <= endMinute)) return undefined;
    const { appliedEvents, ...trace } = advanceTimeV2(play.scenarioState, play.storyTimeMinutes, endMinute - play.storyTimeMinutes, events);
    return { ...trace, applied: appliedEvents.map(({ id }) => id) };
}

export function verifyAbsencePair(old: ScenarioV2, next: ScenarioV2, mappings: ActionIdMapping[], routeAliases: ActionIdMapping[], limits: Limits) {
    const started = performance.now();
    const groups = new Map(mappings.map(({ sceneId, original, candidate }) => [token(sceneId, original), candidate]));
    const collapsed = new Set(mappings.map(({ sceneId, candidate }) => token(sceneId, candidate)));
    const aliases = new Map(routeAliases.map(({ sceneId, original, candidate }) => [token(sceneId, original), candidate]));
    const declared = new Map(old.scenes.flatMap(({ id, actions }) => actions.map((action) => [token(id, action.id), action.outcomes.length] as const)));
    const scenes = new Set<string>();
    const endings = new Set<string>();
    const actions = new Set<string>();
    const outcomes = new Set<string>();
    const nextOutcomes = new Set<string>();
    const outcomeCounts = new Map<string, number>();
    const hits = new Set<string>();
    let transitions = 0;
    function mapped(sceneId: string, id: string): string { return groups.get(token(sceneId, id)) ?? id; }
    function history(entries: ActionHistoryEntryV2[] | undefined) {
        return entries?.map((entry) => ({ ...entry, actionId: mapped(entry.fromSceneId, entry.actionId) }));
    }
    function view(value: PlayViewV2): PlayViewV2 {
        const actions = value.actions.flatMap((action) => {
            const id = mapped(value.currentSceneId, action.id);
            return !action.available && collapsed.has(token(value.currentSceneId, id)) ? [] : [{ ...action, id }];
        });
        return { ...value, actions, ...(value.actionHistory && { actionHistory: history(value.actionHistory) }) };
    }
    function compare(left: PlayDataV2, right: PlayDataV2): Pair {
        equal(left.scenarioVersion, old.version);
        equal(right.scenarioVersion, next.version);
        deepStrictEqual(right, { ...left, scenarioVersion: next.version, ...(left.actionHistory && { actionHistory: history(left.actionHistory) }) });
        const a = buildPlayViewV2(left, old);
        const b = buildPlayViewV2(right, next);
        deepStrictEqual(view(b), view(a));
        scenes.add(a.currentSceneId);
        if (a.ending) endings.add(a.ending.id);
        const available = a.actions.filter((action) => action.available);
        if (left.state === 'PLAYING') ok(available.length, 'Playing view has no available action');
        return { old: left, next: right, available };
    }
    function start(): Pair { return compare(createInitialPlayDataV2(old, 1, 1), createInitialPlayDataV2(next, 1, 1)); }

    function step(pair: Pair, id: string) {
        const scene = pair.old.currentStageId;
        const replacement = mapped(scene, id);
        const actionKey = token(scene, id);
        let outcome = -1;
        let candidateOutcome = -1;
        try {
            const a = executeActionV2(pair.old, old, id, (index) => { outcome = index; });
            const b = executeActionV2(pair.next, next, replacement, (index) => { candidateOutcome = index; });
            equal(b.resultText, a.resultText);
            deepStrictEqual(eventTrace(pair.next, next, b.playData.storyTimeMinutes), eventTrace(pair.old, old, a.playData.storyTimeMinutes));
            const nextPair = compare(a.playData, b.playData);
            actions.add(actionKey);
            const key = token(scene, id, outcome);
            if (!outcomes.has(key)) outcomeCounts.set(actionKey, (outcomeCounts.get(actionKey) ?? 0) + 1);
            outcomes.add(key);
            nextOutcomes.add(token(scene, replacement, candidateOutcome));
            transitions++;
            return nextPair;
        } catch (cause) {
            const trail = pair.old.actionHistory?.map(({ fromSceneId, actionId }) => `${fromSceneId}/${actionId}`).join(' → ');
            throw new Error(`${scene}/${id} → ${replacement} at ${pair.old.storyTimeMinutes} (outcomes ${outcome}/${candidateOutcome}); path ${trail}`, { cause });
        }
    }

    for (const route of routes) {
        let pair = start();
        for (const id of route.actions) {
            const alias = aliases.get(token(pair.old.currentStageId, id));
            const exact = pair.available.find((action) => action.id === id || action.id === alias);
            const choices = exact ? [exact] : pair.available.filter((action) => action.id.startsWith(`${id}_`));
            equal(choices.length, 1, `${route.name}: ${pair.old.currentStageId}/${id}`);
            pair = step(pair, choices[0].id);
        }
        if (route.ending) equal(pair.old.endingId, route.ending);
    }

    const queue = limits.states ? [{ pair: start(), depth: 0 }] : [];
    const seen = new Set(queue.map(({ pair }) => stateKey(pair.old)));
    for (let index = 0; index < queue.length; index++) {
        const { pair, depth } = queue[index];
        if (!pair.available.length) continue;
        if (depth >= limits.depth) { hits.add('depth'); continue; }
        for (const action of pair.available) {
            const result = step(pair, action.id);
            const key = stateKey(result.old);
            if (seen.has(key)) continue;
            if (seen.size >= limits.states) { hits.add('states'); continue; }
            seen.add(key);
            queue.push({ pair: result, depth: depth + 1 });
        }
    }

    const samples = new Map<string, Pair[]>();
    const saved = new Set<string>();
    let random = 93233;
    let completed = 0;
    for (let run = 0; run < limits.seeds; run++) {
        let pair = start();
        for (let index = 0; index < 160 && pair.old.state === 'PLAYING'; index++) {
            if (limits.targetProbes) {
                const scene = pair.old.currentStageId;
                const candidates = samples.get(scene) ?? [];
                const key = stateKey(pair.old);
                if (candidates.length < 96 && !seen.has(key) && !saved.has(key)) {
                    candidates.push(pair);
                    samples.set(scene, candidates);
                    saved.add(key);
                }
            }
            random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
            pair = step(pair, pair.available[Math.floor(random / 4294967296 * pair.available.length)].id);
        }
        if (pair.old.state !== 'PLAYING') completed++;
    }

    let probes = 0;
    const beforeProbes = outcomes.size;
    for (const row of samples.values()) {
        for (const pair of row) {
            for (const action of pair.available) {
                if (probes >= limits.targetProbes) break;
                const key = token(pair.old.currentStageId, action.id);
                if ((outcomeCounts.get(key) ?? 0) === declared.get(key)) continue;
                step(pair, action.id);
                probes++;
            }
        }
    }

    return {
        elapsedMs: Math.round(performance.now() - started), transitions, routes: routes.length, limits, seed: 93233, completed,
        exploration: { states: seen.size, complete: limits.states > 0 && !hits.size, limitsHit: [...hits] },
        targeted: { probes, additionalOutcomes: outcomes.size - beforeProbes },
        coverage: { scenes: { checked: scenes.size, total: old.scenes.length }, actions: { checked: actions.size, total: declared.size },
            outcomes: { checked: outcomes.size, total: [...declared.values()].reduce((total, count) => total + count, 0) },
            candidateOutcomes: nextOutcomes.size, endings: { checked: [...endings].sort(), total: old.endings.length } },
        untested: { scenes: old.scenes.map(({ id }) => id).filter((id) => !scenes.has(id)),
            actions: [...declared.keys()].filter((id) => !actions.has(id)).map((id) => JSON.parse(id) as [string, string]),
            outcomes: [...declared].flatMap(([id, count]) => {
                const [scene, action] = JSON.parse(id) as [string, string];
                const missing = Array.from({ length: count }, (_, index) => index).filter((index) => !outcomes.has(token(scene, action, index)));
                return missing.length ? [{ scene, action, missing }] : [];
            }), endings: old.endings.map(({ id }) => id).filter((id) => !endings.has(id)) },
    };
}

async function verifyCheckpoints(directory: string) {
    const read = (name: string) => readFile(join(directory, `${name}.json`), 'utf8').then(JSON.parse);
    const stages = ['00-baseline', '01-paragraphs', '02-conditional-effects', '03-durations', '04-automatic-tracking', '05-observed-events', '06-compiled'];
    const mappings: ActionIdMapping[] = await read('action-id-map');
    const scenarios: ScenarioV2[] = await Promise.all(stages.map(async (name) => {
        const scenario: unknown = await read(name);
        validateScenarioV2(scenario);
        return scenario;
    }));
    for (let index = 1; index < stages.length; index++) {
        const result = verifyAbsencePair(scenarios[index - 1], scenarios[index], index === 3 ? mappings : [], index > 3 ? mappings : [],
            { states: 0, depth: 0, seeds: 48, targetProbes: 0 });
        await writeFile(join(directory, `${stages[index]}.parity.json`), `${JSON.stringify(result, null, 2)}\n`);
        console.log(`${stages[index]} ${result.transitions} matching transitions`);
    }
    const result = verifyAbsencePair(scenarios[0], scenarios.at(-1)!, mappings, [],
        { states: 5000, depth: 40, seeds: 2000, targetProbes: 6000 });
    await writeFile(join(directory, 'full-parity.json'), `${JSON.stringify(result, null, 2)}\n`);
    const { untested: _untested, ...summary } = result;
    console.log(JSON.stringify(summary));
    if (!result.exploration.complete) {
        console.warn('[EXPLORATION_INCOMPLETE] [unverified] The traversal stopped with states or paths still unverified.');
        return 2;
    }
    return 0;
}

if (import.meta.main) {
    const [directory] = process.argv.slice(2);
    if (!directory || process.argv.length !== 3) {
        console.error('Usage: npm run scenario:verify-absence -- <migration evidence directory>');
        process.exitCode = 1;
    } else {
        verifyCheckpoints(directory).then((code) => { process.exitCode = code; }).catch((error: unknown) => {
            console.error(error);
            process.exitCode = 1;
        });
    }
}
