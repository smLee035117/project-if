import { describe, expect, it } from 'vitest';

import { executeActionV2 } from './action-engine-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import { createV2TestScenario } from './test-fixtures/v2-test-scenario.js';
import { advanceTimeUntilV2, buildScheduledTimeEventsV2 } from './time-engine-v2.js';
import type { ConditionV2, TimeEventV2, TransitionV2 } from './types/scenario-v2.js';

const alarmText = '경보가 울린다.';
const radioText = '무전이 들린다.';
const baseText = '  안내를 확인한다.  \n\n다음 지시를 기다린다. ';

function createScenario() {
    const scenario = createV2TestScenario();
    const action = scenario.scenes[0].actions[0];
    action.when = [];
    action.outcomes = [{ when: [], resultText: baseText, effects: [], transition: { type: 'STAY' } }];
    return scenario;
}

function audibleEvent(id: string, atMinute: number, text: string): TimeEventV2 {
    return {
        id, atMinute, when: [], effects: [{ type: 'SET', path: 'world.insideSmoke', value: true }],
        narration: { text, when: [] },
    };
}

describe('관찰 가능한 시간 사건 서술', () => {
    it('발생과 관찰을 사건 시점에서 구분하고 선택된 사건을 기존 본문 뒤에 시간 순으로 붙인다', () => {
        const scenario = createScenario();
        scenario.autoTrack = { endMinutePath: 'player.minute', fromScenePath: 'player.previousScene' };
        Object.assign(scenario.initialState.player, {
            minute: 0, previousScene: 'EARLIER', deadline: 3, heardAlarm: false, privateAudible: false,
            priorMinute: -1, priorScene: '미기록',
        });
        const alarmHeard: ConditionV2 = { path: 'player.heardAlarm', op: 'EQ', value: true };
        const privateAudible: ConditionV2 = { path: 'player.privateAudible', op: 'EQ', value: true };
        const [scene] = scenario.scenes;
        const [action] = scene.actions;
        scene.actions[0] = {
            ...action,
            durationMinutes: undefined,
            duration: { kind: 'UNTIL', targets: [{
                when: [], minute: { kind: 'STATE', at: 'ACTION_START', path: 'player.deadline' },
            }] },
            outcomes: [{
                when: [
                    { left: { kind: 'TIME', at: 'ACTION_END' }, op: 'EQ', value: 3 },
                    { path: 'player.minute', op: 'EQ', value: 0 },
                ],
                effects: [
                    {
                        type: 'SET_FROM', path: 'player.priorMinute',
                        from: { kind: 'STATE', at: 'ACTION_END', path: 'player.minute' },
                        when: [privateAudible],
                    },
                    {
                        type: 'SET_FROM', path: 'player.priorScene',
                        from: { kind: 'STATE', at: 'ACTION_END', path: 'player.previousScene' },
                        when: [{ op: 'NOT', condition: alarmHeard }],
                    },
                ],
                transition: { type: 'STAY' },
                resultText: baseText,
                narrateEvents: ['repeat', 'radio', 'private', 'skipped', 'alarm'],
            }],
        };
        scenario.timeEvents = [
            audibleEvent('repeat', 2.5, alarmText),
            {
                ...audibleEvent('alarm', 1, alarmText),
                effects: [{ type: 'SET', path: 'player.heardAlarm', value: true }],
                narration: { text: alarmText, when: [alarmHeard] },
            },
            { ...audibleEvent('skipped', 1.25, '실행되지 않은 사건.'), when: [privateAudible] },
            { ...audibleEvent('private', 1.5, '보이지 않는 사건.'), narration: { text: '보이지 않는 사건.', when: [privateAudible] } },
            audibleEvent('unrequested', 1.75, '결과가 선택하지 않은 사건.'),
        ];
        scenario.timeline = [{
            eventId: 'radio', description: '예약된 무전',
            after: { trigger: 'WHEN_BECOMES_TRUE', delayMinutes: 1, when: [privateAudible] },
            effects: [
                { type: 'SET', path: 'player.heardAlarm', value: false },
                { type: 'SET', path: 'player.privateAudible', value: true },
            ],
            narration: { text: radioText, when: [privateAudible] },
        }];
        validateScenarioV2(scenario);

        const { actionHistory: _history, ...saved } = createInitialPlayDataV2(scenario, 1, 1);
        saved.timelineProgress.pending.radio = 2;
        const play = JSON.parse(JSON.stringify(saved)) as typeof saved;
        const time = advanceTimeUntilV2(play.scenarioState, 0, 3, [
            ...scenario.timeEvents, ...buildScheduledTimeEventsV2(scenario.timeline, play.timelineProgress),
        ]);
        expect(time.handledEventIds).toEqual(['alarm', 'skipped', 'private', 'unrequested', 'radio', 'repeat']);
        expect(time.appliedEvents).toEqual([
            { id: 'alarm', observedText: alarmText }, { id: 'private' },
            { id: 'unrequested', observedText: '결과가 선택하지 않은 사건.' },
            { id: 'radio', observedText: radioText }, { id: 'repeat', observedText: alarmText },
        ]);

        const result = executeActionV2(play, scenario, 'E01-A');

        expect(result.resultText).toBe(`${baseText}\n${alarmText}\n${radioText}`);
        expect(result.playData.actionHistory).toEqual([{
            sequence: 1, fromSceneId: 'E01', toSceneId: 'E01', actionId: 'E01-A', actionText: action.text,
            resultText: result.resultText, startedAtMinute: 0, endedAtMinute: 3,
        }]);
        expect(result.playData.scenarioState.player).toMatchObject({
            minute: 3, previousScene: 'E01', priorMinute: 0, priorScene: 'EARLIER',
            heardAlarm: false, privateAudible: true,
        });
        expect(result.playData.timelineProgress).toStrictEqual({ pending: {}, processed: time.handledEventIds });
        expect(Object.keys(result.playData).sort()).toEqual([...Object.keys(play), 'actionHistory', 'endingId'].sort());
        expect(play).toStrictEqual(saved);
    });

    it.each<{ transition: TransitionV2 }>([
        { transition: { type: 'GOTO', sceneId: 'NEXT' } },
        { transition: { type: 'END', endingId: 'TEST_DONE' } },
    ])('$transition.type에서 실제 표시되는 서술의 동일 문구를 중복 추가하지 않는다', ({ transition }) => {
        const scenario = createScenario();
        scenario.scenes.push({ id: 'NEXT', fragments: [{ text: `복도에 도착했다. ${alarmText}`, when: [] }], actions: [] });
        scenario.endings[0].description = `사건이 끝났다. ${alarmText}`;
        scenario.endings[0].requirements = [];
        scenario.timeEvents = [audibleEvent('alarm', 1, alarmText)];
        Object.assign(scenario.scenes[0].actions[0].outcomes[0], { transition, narrateEvents: ['alarm'] });
        validateScenarioV2(scenario);

        const result = executeActionV2(createInitialPlayDataV2(scenario, 1, 1), scenario, 'E01-A');
        expect(result.resultText).toBe(baseText);
    });

    it('원문에 있는 문구와 다음 행동에서 이미 지나간 사건을 반복하지 않는다', () => {
        const scenario = createScenario();
        scenario.timeEvents = [audibleEvent('alarm', 1, alarmText), audibleEvent('radio', 1, radioText)];
        const [outcome] = scenario.scenes[0].actions[0].outcomes;
        outcome.narrateEvents = ['alarm', 'radio'];
        outcome.resultText = `${baseText}\n${alarmText}  `;
        validateScenarioV2(scenario);

        const first = executeActionV2(createInitialPlayDataV2(scenario, 1, 1), scenario, 'E01-A');
        const second = executeActionV2(first.playData, scenario, 'E01-A');

        expect(first.resultText).toBe(`${outcome.resultText}\n${radioText}`);
        expect(second.resultText).toBe(outcome.resultText);
        expect(second.playData.timelineProgress.processed).toEqual(['alarm', 'radio']);
    });

    it('빈 결과문은 선행 개행 없이 서술하고 선택을 생략하면 원문을 보존한다', () => {
        const scenario = createScenario();
        scenario.timeEvents = [audibleEvent('alarm', 1, alarmText)];
        const [outcome] = scenario.scenes[0].actions[0].outcomes;
        validateScenarioV2(scenario);
        const initial = createInitialPlayDataV2(scenario, 1, 1);
        expect(executeActionV2(initial, scenario, 'E01-A').resultText).toBe(baseText);

        outcome.resultText = '';
        outcome.narrateEvents = ['alarm'];
        validateScenarioV2(scenario);
        expect(executeActionV2(initial, scenario, 'E01-A').resultText).toBe(alarmText);
    });
});

describe('시간 사건 서술 Validator', () => {
    it.each([
        { narration: null, error: '.narration.text' },
        { narration: { text: ' \n', when: [] }, error: '.narration.text' },
        { narration: { text: alarmText }, error: '.narration.when' },
        { narration: { text: alarmText, when: [{ op: 'NOT', condition: {
            path: 'world.insideSmoke', op: 'EQ', value: true,
        } }] }, error: '비공개 world 상태' },
        { narration: { text: alarmText, when: [{
            left: { kind: 'TIME', at: 'ACTION_END' }, op: 'EQ', value: 1,
        }] }, error: '행동 평가 참조' },
    ])('잘못된 서술 설정을 거부한다 ($error)', ({ narration, error }) => {
        const scenario = createScenario();
        expect(() => validateScenarioV2({ ...scenario, timeEvents: [{ ...audibleEvent('alarm', 1, alarmText), narration }] }))
            .toThrow(error);
    });

    it.each([
        { ids: true, error: '사건 ID 배열' },
        { ids: [], error: '사건 ID 배열' },
        { ids: ['absent'], error: '고유한 시간 사건 ID' },
        { ids: ['unwritten'], error: '고유한 시간 사건 ID' },
        { ids: ['alarm', 'alarm'], error: '중복' },
    ])('잘못된 결과별 사건 선택을 거부한다 ($error)', ({ ids, error }) => {
        const scenario = createScenario();
        scenario.timeEvents = [audibleEvent('alarm', 1, alarmText), { ...audibleEvent('unwritten', 1, radioText), narration: undefined }];
        const [scene] = scenario.scenes;
        const [action] = scene.actions;
        expect(() => validateScenarioV2({ ...scenario, scenes: [{ ...scene, actions: [{
            ...action, outcomes: [{ ...action.outcomes[0], narrateEvents: ids }],
        }] }] })).toThrow(error);
    });

    it('timeEvents와 timeline에서 이름이 겹치는 사건을 서술 대상으로 사용할 수 없다', () => {
        const scenario = createScenario();
        scenario.timeEvents = [audibleEvent('alarm', 1, alarmText)];
        scenario.timeline = [{
            eventId: 'alarm', description: '같은 ID의 사건', atMinute: 2, when: [], effects: scenario.timeEvents[0].effects,
        }];
        validateScenarioV2(scenario);
        scenario.scenes[0].actions[0].outcomes[0].narrateEvents = ['alarm'];

        expect(() => validateScenarioV2(scenario)).toThrow('서술이 있는 고유한 시간 사건 ID');
    });
});
