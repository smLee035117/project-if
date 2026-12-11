import { isDeepStrictEqual } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';

import { executeActionV2, selectOutcome } from './action-engine-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { buildPlayViewV2 } from './play-view-builder-v2.js';
import { loadScenarioV2 } from './scenario-loader-v2.js';
import { baselineVersion } from '../scenario-authoring/absence-migration.js';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import { applyEffect, applyOutcomeEffects, evaluateConditions } from './state-engine-v2.js';
import { explainFireOutcomes, normalExitAskOutcomes } from '../scenario-authoring/absence-outcome-rules.js';
import type { ScenarioState, StateMap, StateValue } from './types/play-v2.js';
import type { ActionV2, ScenarioV2 } from './types/scenario-v2.js';

type StateDomain = Record<string, readonly StateValue[]>;

function booleans(...keys: string[]): StateDomain {
    return Object.fromEntries(keys.map((key) => [key, [false, true]]));
}

function combinations(domain: StateDomain): StateMap[] {
    return Object.entries(domain).reduce<StateMap[]>((rows, [key, values]) => rows.flatMap(
        (row) => values.map((value) => ({ ...row, [key]: value })),
    ), [{}]);
}

const sources = ['none', 'rumor', 'hearsay', 'witness', 'direct'];
// The handoff compared both sides of the 34-minute boundary on these state axes.
const cases = [
    {
        sceneId: 'extra_leave_talk', actionId: 'explain_fire', outcomes: explainFireOutcomes,
        originalOutcomeCount: 160, expectedInputs: 35072,
        player: {
            ...booleans('heard', 'friendKnows', 'locationHeard', 'friendLocation', 'ambientLocationHeard', 'witnessAsked', 'staffTold'),
            fireSource: sources, friendSource: sources,
        },
        world: booleans('visitor', 'movement', 'alarm', 'staffConfirmed'),
        startWorld: {},
    },
    {
        sceneId: 'normal_exit', actionId: 'ask', outcomes: normalExitAskOutcomes,
        originalOutcomeCount: 172, expectedInputs: 40960,
        player: {
            ...booleans('heard', 'locationHeard', 'obs_rumorAvailable', 'friendKnows', 'normalExitVisited',
                'ambientLocationHeard', 'witnessAsked', 'staffTold'),
            fireSource: sources,
        },
        world: booleans('visitor', 'movement', 'alarm', 'staffConfirmed', 'rumorAvailable'),
        startWorld: booleans('movement', 'rumorAvailable'),
    },
];

function getAction(scenario: ScenarioV2, sceneId: string, actionId: string): ActionV2 {
    const action = scenario.scenes.find((scene) => scene.id === sceneId)?.actions.find((item) => item.id === actionId);
    if (!action) throw new Error(`Missing scenario action ${sceneId}/${actionId}`);
    return action;
}

describe('부재중 조건부 효과 동등성', () => {
    let baseline: ScenarioV2;
    let converted: ScenarioV2;

    beforeAll(async () => {
        baseline = await loadScenarioV2('absence_01', baselineVersion);
        converted = {
            ...baseline,
            scenes: baseline.scenes.map((scene) => {
                const conversion = cases.find(({ sceneId }) => sceneId === scene.id);
                if (!conversion) return scene;
                return {
                    ...scene,
                    actions: scene.actions.map((action) => action.id === conversion.actionId
                        ? { ...action, outcomes: conversion.outcomes }
                        : action),
                };
            }),
        };
        validateScenarioV2(converted);
    });

    it.each(cases)('$sceneId/$actionId의 $expectedInputs개 입력에서 상태·전이·결과문이 일치한다', (row) => {
        const original = getAction(baseline, row.sceneId, row.actionId);
        const replacement = getAction(converted, row.sceneId, row.actionId);
        const fixedMinutes = original.durationMinutes;
        if (fixedMinutes === undefined) throw new Error('Expected the original action to use a fixed duration');
        expect(original.outcomes).toHaveLength(row.originalOutcomeCount);
        expect(replacement.outcomes.length).toBeLessThan(original.outcomes.length);

        const initial = baseline.initialState;
        const worlds = combinations(row.world);
        const startWorlds = combinations(row.startWorld);
        let compared = 0;

        for (const player of combinations(row.player)) {
            for (const world of worlds) {
                const endState: ScenarioState = {
                    ...initial, player: { ...initial.player, ...player }, world: { ...initial.world, ...world },
                };
                for (const startWorld of startWorlds) {
                    const startState = { ...endState, world: { ...endState.world, ...startWorld } };
                    for (const endMinute of [33, 35]) {
                        const startMinute = endMinute - fixedMinutes;
                        if (!evaluateConditions(startState, original.when, {
                            startState, endState: startState, startMinute, endMinute: startMinute,
                        })) continue;

                        const context = { startState, endState, startMinute, endMinute };
                        const before = selectOutcome(endState, original.outcomes, context);
                        const after = selectOutcome(endState, replacement.outcomes, context);
                        const expected = {
                            state: applyEffect(endState, before.effects, context),
                            transition: before.transition,
                            resultText: before.resultText,
                        };
                        const actual = {
                            state: applyOutcomeEffects(context, after.effects),
                            transition: after.transition,
                            resultText: after.resultText,
                        };
                        if (!isDeepStrictEqual(actual, expected)) {
                            expect(actual, JSON.stringify({ player, world, startWorld, endMinute })).toStrictEqual(expected);
                        }
                        compared++;
                    }
                }
            }
        }

        expect(compared).toBe(row.expectedInputs);
    }, 60000);

    it.each([
        {
            scene: 'normal_exit', minute: 30.25,
            actions: ['stairs', 'enter', 'no', 'solo', 'stay_until_0_10', 'ask'],
        },
        {
            scene: 'extra_leave_talk', minute: 32.75,
            actions: ['lift', 'watch', 'tell_door', 'yes', 'solo', 'both', 'listen', 'investigate', 'staff',
                'bath_continue', 'skip', 'tell', 'solo_check', 'ask', 'back', 'leave', 'explain_fire'],
        },
    ])('$scene까지 실제 플레이를 재현하고 실행 결과와 뷰를 비교한다', ({ scene, minute, actions }) => {
        let original = createInitialPlayDataV2(baseline, 1, 1);
        let replacement = structuredClone(original);

        for (const id of actions) {
            const before = executeActionV2(original, baseline, id);
            const after = executeActionV2(replacement, converted, id);
            expect(after, `${original.currentStageId}/${id}`).toStrictEqual(before);
            original = before.playData;
            replacement = after.playData;
            expect(buildPlayViewV2(replacement, converted)).toEqual(buildPlayViewV2(original, baseline));
        }

        expect(replacement.actionHistory?.at(-1)).toMatchObject({ fromSceneId: scene, endedAtMinute: minute });
    });
});
