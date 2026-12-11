import { describe, expect, it } from 'vitest';

import { executeActionV2 } from './action-engine-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import type { ConditionV2, DynamicDurationV2, ScenarioV2 } from './types/scenario-v2.js';

const finishAt: DynamicDurationV2['targets'][number]['minute'] = {
    kind: 'STATE', at: 'ACTION_START', path: 'player.finishAt',
};

function createScenario(targets: DynamicDurationV2['targets']): ScenarioV2 {
    return {
        schemaVersion: 2,
        scenarioId: 'duration_test',
        version: '1.0.0',
        title: '동적 소요시간 테스트',
        initialSceneId: 'START',
        initialState: {
            world: { privateTarget: 9 },
            player: { finishAt: 4.31, trace: 0, completion: 0, reported: false },
            knowledge: { knownFacts: [] },
        },
        scenes: [{
            id: 'START', description: '대기 중이다.',
            actions: [{
                id: 'WAIT', text: '기다린다.', when: [],
                duration: { kind: 'UNTIL', targets },
                outcomes: [{ when: [], resultText: '대기했다.', effects: [], transition: { type: 'STAY' } }],
            }],
        }],
        endings: [{ id: 'END', title: '종료', description: '종료되었습니다.', state: 'CLEARED', requirements: [] }],
    };
}

const atStart: ConditionV2 = { left: { kind: 'TIME', at: 'ACTION_START' }, op: 'EQ', value: 4.1 };
const pastFour: ConditionV2 = { path: 'player.finishAt', op: 'GT', value: 4 };

describe('동적 행동 소요시간 실행', () => {
    it('시작 상태에서 목표를 확정하고 기존 순서로 시작 이후·목표 시각까지 사건을 적용한다', () => {
        const scenario = createScenario([
            { when: [atStart, pastFour], minute: finishAt },
            { when: [{ op: 'NOT', condition: pastFour }], minute: 6 },
        ]);
        scenario.timeEvents = [
            {
                id: 'endpoint', atMinute: 4.31, when: [{ path: 'player.trace', op: 'EQ', value: 12 }],
                effects: [{ type: 'ADD', path: 'player.trace', value: 1 }],
            },
            {
                id: 'already-at-start', atMinute: 4.1, when: [],
                effects: [{ type: 'SET', path: 'player.trace', value: 99 }],
            },
            {
                id: 'first', atMinute: 4.2, when: [{ path: 'player.trace', op: 'EQ', value: 0 }],
                effects: [
                    { type: 'SET', path: 'player.trace', value: 1 },
                    { type: 'SET', path: 'player.finishAt', value: 4.19 },
                ],
            },
            {
                id: 'after-target', atMinute: 4.32, when: [],
                effects: [{ type: 'SET', path: 'player.trace', value: 99 }],
            },
        ];
        scenario.timeline = [{
            eventId: 'scheduled', description: '같은 시각의 상대 사건',
            after: {
                trigger: 'WHEN_BECOMES_TRUE', delayMinutes: 1,
                when: [{ path: 'player.reported', op: 'EQ', value: true }],
            },
            effects: [{ type: 'ADD', path: 'player.trace', value: 11 }],
        }];
        const [outcome] = scenario.scenes[0].actions[0].outcomes;
        outcome.when = [
            atStart,
            { left: { kind: 'TIME', at: 'ACTION_END' }, op: 'EQ', value: 4.31 },
            { path: 'player.trace', op: 'EQ', value: 13 },
        ];
        outcome.effects = [
            { type: 'SET_FROM', path: 'player.completion', from: { kind: 'TIME', at: 'ACTION_END' } },
            { type: 'ADD', path: 'player.trace', value: 4 },
        ];
        validateScenarioV2(scenario);
        const play = createInitialPlayDataV2(scenario, 1, 0);
        play.storyTimeMinutes = 4.1;
        play.timelineProgress.pending.scheduled = 4.2;
        const before = structuredClone(play);

        const result = executeActionV2(play, scenario, 'WAIT');

        expect(result.playData.storyTimeMinutes).toBe(4.31);
        expect(result.playData.scenarioState.player).toMatchObject({ finishAt: 4.19, completion: 4.31, trace: 17 });
        expect(result.playData.timelineProgress).toEqual({ processed: ['first', 'scheduled', 'endpoint'], pending: {} });
        expect(result.playData.actionHistory?.at(-1)).toMatchObject({ startedAtMinute: 4.1, endedAtMinute: 4.31 });
        expect(play).toStrictEqual(before);
    });

    it('1/100분 차이의 목표 시각에 정확히 도달하고 같은 목표로 반복 진행하는 요청을 거부한다', () => {
        const scenario = createScenario([{ when: [], minute: 0.3 }]);
        validateScenarioV2(scenario);
        const play = createInitialPlayDataV2(scenario, 1, 0);
        play.storyTimeMinutes = 0.29;

        const { playData } = executeActionV2(play, scenario, 'WAIT');

        expect(playData.storyTimeMinutes).toBe(0.3);
        expect(() => executeActionV2(playData, scenario, 'WAIT')).toThrow('목표 시각은 시작 시각보다 뒤');
        expect(playData.version).toBe(1);
    });

    it.each([
        { targets: [{ when: [atStart], minute: 4.1 }], count: 0 },
        { targets: [{ when: [], minute: 4 }, { when: [pastFour], minute: 5 }], count: 2 },
    ])('일치하는 목표 시각 규칙이 $count개면 거부한다', ({ targets, count }) => {
        const scenario = createScenario(targets);
        validateScenarioV2(scenario);
        const play = createInitialPlayDataV2(scenario, 1, 0);

        expect(() => executeActionV2(play, scenario, 'WAIT')).toThrow(`일치하는 목표 시각 규칙 ${count}개`);
        expect(play.storyTimeMinutes).toBe(0);
    });

    it('이미 지난 목표 시각을 거부한다', () => {
        const scenario = createScenario([{ when: [], minute: 2 }]);
        validateScenarioV2(scenario);
        const play = createInitialPlayDataV2(scenario, 1, 0);
        play.storyTimeMinutes = 3;

        expect(() => executeActionV2(play, scenario, 'WAIT')).toThrow('목표 시각은 시작 시각보다 뒤');
    });

    it.each([-1, 0.123, Number.POSITIVE_INFINITY, Number.NaN])('실행 중 참조값 %s을 재검증한다', (value) => {
        const scenario = createScenario([{ when: [], minute: finishAt }]);
        validateScenarioV2(scenario);
        const play = createInitialPlayDataV2(scenario, 1, 0);
        play.scenarioState.player.finishAt = value;

        expect(() => executeActionV2(play, scenario, 'WAIT')).toThrow('목표 시각이 올바르지 않습니다');
    });

    it('고정 0분 행동은 기존처럼 시간을 진행하지 않고 처리한다', () => {
        const scenario = createScenario([{ when: [], minute: 1 }]);
        const action = scenario.scenes[0].actions[0];
        scenario.scenes[0].actions[0] = { ...action, duration: undefined, durationMinutes: 0 };
        validateScenarioV2(scenario);
        const play = createInitialPlayDataV2(scenario, 1, 0);
        play.storyTimeMinutes = 1;

        const { playData } = executeActionV2(play, scenario, 'WAIT');

        expect(playData.storyTimeMinutes).toBe(1);
        expect(playData.actionHistory?.at(-1)).toMatchObject({ startedAtMinute: 1, endedAtMinute: 1 });
        expect(playData.version).toBe(1);
    });
});

describe('동적 행동 소요시간 Validator', () => {
    function validateDuration(overrides: Record<string, unknown>) {
        const scenario = createScenario([{ when: [], minute: 1 }]);
        const [scene] = scenario.scenes;
        validateScenarioV2({ ...scenario, scenes: [{ ...scene, actions: [{ ...scene.actions[0], ...overrides }] }] });
    }

    it.each([
        { fields: { duration: undefined }, error: 'durationMinutes가 올바르지 않습니다' },
        { fields: { durationMinutes: 1 }, error: 'duration과 durationMinutes' },
        { fields: { duration: null }, error: 'duration.kind' },
        { fields: { duration: { kind: 'OTHER', targets: [] } }, error: 'duration.kind' },
        { fields: { duration: { kind: 'UNTIL', targets: [] } }, error: 'duration.targets' },
        { fields: { duration: { kind: 'UNTIL', targets: {} } }, error: 'duration.targets' },
    ])('잘못된 소요시간 구조를 거부한다 ($error)', ({ fields, error }) => {
        expect(() => validateDuration(fields)).toThrow(error);
    });

    it.each([
        { minute: undefined, when: [], error: 'targets[0].minute' },
        { minute: -0.01, when: [], error: 'targets[0].minute' },
        { minute: 0.123, when: [], error: 'targets[0].minute' },
        { minute: Infinity, when: [], error: 'targets[0].minute' },
        { minute: NaN, when: [], error: 'targets[0].minute' },
        { minute: 3, when: null, error: 'targets[0].when' },
        { minute: { kind: 'STATE', at: 'ACTION_START', path: 'player.reported' }, when: [], error: 'targets[0].minute' },
        { minute: { kind: 'STATE', at: 'ACTION_START', path: 'player.missing' }, when: [], error: '존재하지 않는 값' },
        { minute: { kind: 'STATE', at: 'ACTION_START', path: 'world.privateTarget' }, when: [], error: 'player 상태만' },
        { minute: { kind: 'STATE', at: 'ACTION_END', path: 'player.finishAt' }, when: [], error: 'ACTION_START만' },
        { minute: { kind: 'TIME', at: 'ACTION_START' }, when: [], error: 'player 상태만' },
        { minute: 3, when: [{ left: { kind: 'TIME', at: 'ACTION_END' }, op: 'EQ', value: 4 }], error: 'ACTION_START만' },
        {
            minute: 3,
            when: [{ op: 'NOT', condition: { path: 'world.privateTarget', op: 'EQ', value: 4 } }],
            error: '비공개 world 상태',
        },
    ])('잘못된 목표를 거부한다 ($error)', ({ minute, when, error }) => {
        expect(() => validateDuration({ duration: { kind: 'UNTIL', targets: [{ minute, when }] } })).toThrow(error);
    });
});
