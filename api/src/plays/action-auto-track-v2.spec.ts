import { describe, expect, it } from 'vitest';

import { executeActionV2 } from './action-engine-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import { createV2TestScenario } from './test-fixtures/v2-test-scenario.js';
import type { AutoTrackV2, TransitionV2 } from './types/scenario-v2.js';

const tracking: AutoTrackV2 = { endMinutePath: 'player.minute', fromScenePath: 'player.previousScene' };

function createTrackedScenario() {
    const scenario = createV2TestScenario();
    scenario.autoTrack = tracking;
    Object.assign(scenario.initialState.player, { minute: 0, previousScene: 'EARLIER', location: '처음' });
    scenario.scenes.push({ id: 'NEXT', description: '복도에 도착했다.', location: '복도', actions: [] });
    return scenario;
}

describe('자동 상태 기록', () => {
    it.each<{ transition: TransitionV2; previousScene: string; sceneId: string; location: string }>([
        { transition: { type: 'STAY' }, previousScene: 'E01', sceneId: 'E01', location: '처음' },
        { transition: { type: 'GOTO', sceneId: 'NEXT' }, previousScene: 'E01', sceneId: 'NEXT', location: '복도' },
        { transition: { type: 'END', endingId: 'TEST_DONE' }, previousScene: 'EARLIER', sceneId: 'E01', location: '처음' },
    ])('$transition.type 뒤에 시각·출발 장면·시간 예약을 기록한다', ({ transition, previousScene, sceneId, location }) => {
        const scenario = createTrackedScenario();
        scenario.scenes[0].actions[0].outcomes[0].transition = transition;
        scenario.endings[0].requirements.push(
            { path: 'player.minute', op: 'EQ', value: 2 },
            { path: 'player.previousScene', op: 'EQ', value: 'EARLIER' },
        );
        scenario.timeline = [{
            eventId: 'check-report', description: '기록 이후 예약',
            after: {
                trigger: 'WHEN_BECOMES_TRUE', delayMinutes: 2,
                when: [{ path: 'player.minute', op: 'EQ', value: 2 }],
            },
            effects: [{ type: 'SET', path: 'world.insideSmoke', value: true }],
        }];
        validateScenarioV2(scenario);
        const play = createInitialPlayDataV2(scenario, 1, 1);
        play.storyTimeMinutes = 1;
        const { playData } = executeActionV2(play, scenario, 'E01-A');

        expect(playData.storyTimeMinutes).toBe(2);
        expect(playData.currentStageId).toBe(sceneId);
        expect(playData.scenarioState.player).toMatchObject({ minute: 2, previousScene, location, reported119: true });
        expect(playData.timelineProgress.pending).toEqual(transition.type === 'END' ? {} : { 'check-report': 4 });
        expect(playData.actionHistory?.at(-1)).toMatchObject({ fromSceneId: 'E01', toSceneId: sceneId, endedAtMinute: 2 });
        expect(play.scenarioState.player).toMatchObject({ minute: 0, previousScene: 'EARLIER', location: '처음' });
    });

    it('설정한 필드만 0분 행동에서도 갱신한다', () => {
        const scenario = createTrackedScenario();
        scenario.autoTrack = { endMinutePath: 'player.minute' };
        scenario.scenes[0].actions[0].durationMinutes = 0;
        validateScenarioV2(scenario);
        const play = createInitialPlayDataV2(scenario, 1, 1);
        play.storyTimeMinutes = 1.75;

        const { playData } = executeActionV2(play, scenario, 'E01-A');

        expect(playData.storyTimeMinutes).toBe(1.75);
        expect(playData.scenarioState.player).toMatchObject({ minute: 1.75, previousScene: 'EARLIER' });
    });

    it.each([
        { autoTrack: null, error: 'autoTrack에는' },
        { autoTrack: {}, error: 'autoTrack에는' },
        { autoTrack: { endMinutePath: 'world.insideSmoke' }, error: 'player 상태 경로' },
        { autoTrack: { fromScenePath: 'player.location' }, error: '위치 필드' },
        { autoTrack: { endMinutePath: 'player.previousScene' }, error: 'number 형식' },
        { autoTrack: { fromScenePath: 'player.minute' }, error: 'string 형식' },
        { autoTrack: { fromScenePath: 'player.missing' }, error: '존재하지 않는 값' },
        { autoTrack: { endMinutePath: 'player.minute', fromScenePath: 'player.minute' }, error: '중복' },
    ])('잘못된 자동 기록 설정을 거부한다 ($error)', ({ autoTrack, error }) => {
        expect(() => validateScenarioV2({ ...createTrackedScenario(), autoTrack })).toThrow(error);
    });

    it('조건이 거짓인 명시적 효과와도 소유 경로 충돌을 허용하지 않는다', () => {
        const scenario = createTrackedScenario();
        scenario.scenes[0].actions[0].outcomes[0].effects.push({
            type: 'SET_FROM', path: 'player.minute', from: { kind: 'TIME', at: 'ACTION_END' },
            when: [{ path: 'player.reported119', op: 'EQ', value: true }],
        });

        expect(() => validateScenarioV2(scenario)).toThrow('자동 기록 경로 player.minute');
    });

    const effects = [{ type: 'SET', path: 'player.previousScene', value: 'OVERRIDE' }] as const;
    it.each([
        { timeEvents: [{ id: 'event', atMinute: 1, when: [], effects }] },
        { timeline: [{ eventId: 'event', description: '절대 사건', atMinute: 1, when: [], effects }] },
        { timeline: [{ eventId: 'event', description: '상대 사건',
            after: { trigger: 'WHEN_BECOMES_TRUE', delayMinutes: 1, when: [] }, effects }] },
    ])('시간 사건이 자동 기록 경로에 쓰면 거부한다', (eventFields) => {
        expect(() => validateScenarioV2({ ...createTrackedScenario(), ...eventFields }))
            .toThrow('자동 기록 경로 player.previousScene');
    });
});
