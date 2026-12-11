import { isDeepStrictEqual } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';

import { executeActionV2 } from './action-engine-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { buildPlayViewV2 } from './play-view-builder-v2.js';
import { loadScenarioV2 } from './scenario-loader-v2.js';
import { baselineVersion } from '../scenario-authoring/absence-migration.js';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import type { PlayDataV2 } from './types/play-v2.js';
import type { ActionV2, AutoTrackV2, OutcomeEffectV2, OutcomeV2, ScenarioV2 } from './types/scenario-v2.js';

const track: AutoTrackV2 = { endMinutePath: 'player.minute', fromScenePath: 'player.previousScene' };
const alarmText = '경보음이 들리기 시작한다.';
const alarmRoute = ['lift', 'watch', 'tell_door', 'yes', 'solo', 'both', 'listen', 'investigate', 'staff',
    'bath_continue', 'skip', 'tell', 'solo_check', 'wait', 'wait', 'wait'];
const endingRoutes = [
    { ending: 'E_EARLY', actions: ['stairs', 'enter', 'no', 'solo', 'stay', 'follow', 'south', 'exit', 'go'] },
    { ending: 'E_INJURY', actions: ['stairs', 'enter', 'yes', 'solo', 'stay', 'wait', 'wait', 'leave', 'south', 'risk', 'retreat', 'call'] },
    { ending: 'E_RESCUED', actions: ['stairs', 'watch', 'tell_door', 'yes', 'sing', 'drink', 'song_until_1_31',
        'leave', 'split', 'help', 'return', 'lift', 'stairs', 'back', 'north', 'retreat', 'ask_shelter', 'near',
        'phone', 'relay', 'wait', 'wait', 'respond'] },
    { ending: 'E_COLLAPSE', actions: ['lift', 'watch', 'leave', 'yes', 'sing', 'stay_until_1_38', 'wait', 'check',
        'refund', 'record', 'north', 'try', 'south', 'risk', 'continue'] },
];

function convertForComparison(baseline: ScenarioV2): ScenarioV2 {
    let minuteWrites = 0;
    let sceneWrites = 0;
    let replacedAlarmOutcomes = 0;
    const converted: ScenarioV2 = {
        ...baseline,
        autoTrack: track,
        timeline: baseline.timeline?.map((event) => event.eventId === 'alarm' ? {
            ...event,
            narration: { text: alarmText, when: [{ path: 'player.location', op: 'EQ', value: '2층 · 공용홀' }] },
        } : event),
        scenes: baseline.scenes.map((scene) => ({
            ...scene,
            actions: scene.actions.map((action): ActionV2 => {
                const alarmWait = scene.id === 'solo_hall' && action.id === 'wait_until_136';
                const outcomes = action.outcomes.map((outcome): OutcomeV2 => {
                    const expected: OutcomeEffectV2[] = [
                        { type: 'SET_FROM', path: 'player.minute', from: { kind: 'TIME', at: 'ACTION_END' } },
                    ];
                    if (outcome.transition.type !== 'END') {
                        expected.push({ type: 'SET', path: 'player.previousScene', value: scene.id });
                    }
                    const tracked = outcome.effects.filter(({ path }) => path === track.endMinutePath || path === track.fromScenePath);
                    if (!isDeepStrictEqual(tracked, expected)) {
                        expect(tracked, `${scene.id}/${action.id}/${outcome.transition.type}`).toStrictEqual(expected);
                    }
                    minuteWrites++;
                    sceneWrites += expected.length - 1;
                    const effects = outcome.effects.filter(({ path }) => path !== track.endMinutePath && path !== track.fromScenePath);
                    if (alarmWait && outcome.resultText === alarmText) {
                        replacedAlarmOutcomes++;
                        return { ...outcome, effects, resultText: '', narrateEvents: ['alarm'] };
                    }
                    return { ...outcome, effects };
                });
                return alarmWait ? {
                    ...action, outcomes, durationMinutes: undefined,
                    duration: { kind: 'UNTIL', targets: [{ when: [], minute: 37 }] },
                } : { ...action, outcomes };
            }),
        })),
    };
    expect({ minuteWrites, sceneWrites, replacedAlarmOutcomes }).toEqual({
        minuteWrites: 3265, sceneWrites: 3218, replacedAlarmOutcomes: 2,
    });
    validateScenarioV2(converted);
    return converted;
}

describe('부재중 자동 기록과 관찰 서술의 실행 동등성', () => {
    let baseline: ScenarioV2;
    let converted: ScenarioV2;

    beforeAll(async () => {
        baseline = await loadScenarioV2('absence_01', baselineVersion);
        converted = convertForComparison(baseline);
    });

    function compareStep(play: PlayDataV2, id: string): PlayDataV2 {
        const before = executeActionV2(play, baseline, id);
        const after = executeActionV2(play, converted, id);
        expect(after, `${play.currentStageId}/${id} at ${play.storyTimeMinutes}`).toStrictEqual(before);
        expect(buildPlayViewV2(after.playData, converted)).toStrictEqual(buildPlayViewV2(before.playData, baseline));
        return after.playData;
    }

    function startPath(): PlayDataV2 {
        const play = createInitialPlayDataV2(baseline, 1, 1);
        expect(buildPlayViewV2(play, converted)).toStrictEqual(buildPlayViewV2(play, baseline));
        return play;
    }

    function walk(actions: string[], start = startPath()): PlayDataV2 {
        let play = start;
        for (const key of actions) {
            const choices = buildPlayViewV2(play, baseline).actions.filter(({ id, available }) =>
                available && (id === key || id.startsWith(`${key}_`)),
            );
            expect(choices, `${play.currentStageId}/${key} at ${play.storyTimeMinutes}`).toHaveLength(1);
            play = compareStep(play, choices[0].id);
        }
        return play;
    }

    it.each(endingRoutes)('$ending까지 전체 상태·이력·뷰가 일치한다', ({ ending, actions }) => {
        expect(walk(actions).endingId).toBe(ending);
    });

    it('34분 공용홀 대기가 37분에 실제 경보음을 한 번 서술한다', () => {
        const before = walk(alarmRoute);
        expect(before).toMatchObject({
            currentStageId: 'solo_hall', storyTimeMinutes: 34, scenarioState: { world: { alarm: false } },
        });

        const after = walk(['wait_until_136'], before);

        expect(after).toMatchObject({
            storyTimeMinutes: 37, currentStageId: 'solo_alarm',
            scenarioState: { world: { alarm: true }, player: { minute: 37, previousScene: 'solo_hall' } },
        });
        expect(after.timelineProgress.processed).toContain('alarm');
        expect(after.actionHistory?.at(-1)?.resultText).toBe(alarmText);
        walk(['back'], after);
        walk(['call'], after);
    });

    it('고정 seed 플레이 24판에서 모든 행동 결과와 뷰가 일치한다', () => {
        let seed = 93233;
        let steps = 0;
        for (let run = 0; run < 24; run++) {
            let play = startPath();
            for (let step = 0; step < 150 && play.state === 'PLAYING'; step++) {
                const available = buildPlayViewV2(play, baseline).actions.filter((action) => action.available);
                expect(available.length, `${play.currentStageId} at ${play.storyTimeMinutes}`).toBeGreaterThan(0);
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                play = compareStep(play, available[Math.floor(seed / 4294967296 * available.length)].id);
                steps++;
            }
            expect(['CLEARED', 'FAILED']).toContain(play.state);
        }
        console.info(`Phase 4 absence parity seed 93233: 24 completed plays, ${steps} matching actions`);
    });
});
