
import { describe, it, expect } from 'vitest';

import { buildPlayViewV2 } from './play-view-builder-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';

import type { ConditionV2, NarrativeFragmentV2, ScenarioV2 } from './types/scenario-v2.js';

const scenario: ScenarioV2 = {
    schemaVersion: 2,
    scenarioId: 'view_test_01',
    version: '1.0.0',
    title: '화재 상황 테스트',
    initialSceneId: 'E01',

    initialState: {
        world: {
            insideSmoke: false,
        },
        player: {
            reported119: false,
        },
        knowledge: {
            knownFacts: ['alarm_heard'],
        },
    },

    scenes: [
        {
            id: 'E01',
            description: '거실에서 화재경보가 울립니다.',
            actions: [
                {
                    id: 'REPORT',
                    text: '119에 신고한다.',
                    when: [
                        {
                            path: 'player.reported119',
                            op: 'EQ',
                            value: false,
                        },
                    ],
                    durationMinutes: 1,
                    outcomes: [
                        {
                            when: [],
                            resultText: '신고했습니다.',
                            effects: [],
                            transition: { type: 'STAY' },
                        },
                    ],
                },
                {
                    id: 'REPORT_AGAIN',
                    text: '다시 신고한다.',
                    when: [
                        {
                            path: 'player.reported119',
                            op: 'EQ',
                            value: true,
                        },
                    ],
                    durationMinutes: 1,
                    outcomes: [
                        {
                            when: [],
                            resultText: '다시 신고했습니다.',
                            effects: [],
                            transition: { type: 'STAY' },
                        },
                    ],
                },
            ],
        },
    ],

    endings: [
        {
            id: 'TEST_END',
            state: 'CLEARED',
            title: '테스트 종료',
            description: '상황이 종료되었습니다.',
            requirements: [],
        },
    ],
};

describe('buildPlayViewV2', () => {
    it('현재 장면과 행동 목록을 반환한다', () => {
        const playData = createInitialPlayDataV2(scenario, 1, 0);

        const view = buildPlayViewV2(playData, scenario);

        expect(view.scenarioTitle).toBe('화재 상황 테스트');
        expect(view.currentSceneId).toBe('E01');
        expect(view.sceneDescription).toBe(
            '거실에서 화재경보가 울립니다.',
        );

        expect(view.actions).toEqual([
            {
                id: 'REPORT',
                text: '119에 신고한다.',
                available: true,
            },
            {
                id: 'REPORT_AGAIN',
                text: '다시 신고한다.',
                available: false,
            },
        ]);

        expect(view.version).toBe(0);

    });

    it('변경된 플레이 버전을 조회 응답에 반영한다', () => {
        const playData = createInitialPlayDataV2(scenario, 1, 0);

        playData.version = 3;

        const view = buildPlayViewV2(playData, scenario);

        expect(view.version).toBe(3);
        expect(playData.version).toBe(3);
    });

    it('비공개 상태와 행동 결과를 응답에 포함하지 않는다', () => {
        const playData = createInitialPlayDataV2(scenario, 1, 0);

        const view = buildPlayViewV2(playData, scenario);
        const response = JSON.stringify(view);

        expect(response).not.toContain('insideSmoke');
        expect(response).not.toContain('scenarioState');
        expect(response).not.toContain('신고했습니다.');
        expect(view.knownFacts).toEqual(['alarm_heard']);
        expect(view.ending).toBeUndefined();
    });

    it('world 조건을 사용하는 행동 조회를 거부한다', () => {
        const testScenario = structuredClone(scenario);

        testScenario.scenes[0]!.actions[0]!.when = [
            {
                path: 'world.insideSmoke',
                op: 'EQ',
                value: false,
            },
        ];

        const playData = createInitialPlayDataV2(testScenario, 1, 0);

        expect(() =>
            buildPlayViewV2(playData, testScenario),
        ).toThrow('비공개 world 상태를 행동 실행 조건에 사용할 수 없습니다.');
    });

    it('종료된 플레이에서는 행동을 숨기고 엔딩을 제공한다', () => {
        const playData = createInitialPlayDataV2(scenario, 1, 0);

        playData.state = 'CLEARED';
        playData.endingId = 'TEST_END';

        const view = buildPlayViewV2(playData, scenario);

        expect(view.actions).toEqual([]);
        expect(view.ending).toEqual({
            id: 'TEST_END',
            title: '테스트 종료',
            description: '상황이 종료되었습니다.',
        });
    });

    it('플레이와 시나리오 버전이 다르면 거부한다', () => {
        const playData = createInitialPlayDataV2(scenario, 1, 0);
        playData.scenarioVersion = '9.9.9';

        expect(() =>
            buildPlayViewV2(playData, scenario),
        ).toThrow('시나리오 정보가 일치하지 않습니다.');
    });

    it('공개 지식 배열은 원본과 별도의 객체로 반환한다', () => {
        const playData = createInitialPlayDataV2(scenario, 1, 0);

        const view = buildPlayViewV2(playData, scenario);

        view.knownFacts.push('smoke_seen');

        expect(playData.scenarioState.knowledge.knownFacts)
            .toEqual(['alarm_heard']);
    });



});

describe('조건부 엔딩 서술', () => {
    function createEndedPlay() {
        const testScenario = structuredClone(scenario);
        const playData = createInitialPlayDataV2(testScenario, 1, 0);

        playData.state = 'CLEARED';
        playData.endingId = 'TEST_END';

        return { testScenario, playData };
    }

    it('일치하는 서술이 없으면 기본 설명을 반환한다', () => {
        const { testScenario, playData } = createEndedPlay();

        testScenario.endings[0].narratives = [
            {
                when: [
                    {
                        path: 'player.reported119',
                        op: 'EQ',
                        value: true,
                    },
                ],
                text: '신고 후 구조되었습니다.',
            },
        ];

        const view = buildPlayViewV2(playData, testScenario);

        expect(view.ending?.description)
            .toBe('상황이 종료되었습니다.');
    });

    it('일치하는 서술이 하나이면 해당 설명을 반환한다', () => {
        const { testScenario, playData } = createEndedPlay();

        testScenario.endings[0].narratives = [
            {
                when: [
                    {
                        path: 'player.reported119',
                        op: 'EQ',
                        value: false,
                    },
                ],
                text: '신고하지 않은 상태에서 구조되었습니다.',
            },
        ];

        const view = buildPlayViewV2(playData, testScenario);

        expect(view.ending?.description)
            .toBe('신고하지 않은 상태에서 구조되었습니다.');
    });

    it('일치하는 서술이 두 개 이상이면 거부한다', () => {
        const { testScenario, playData } = createEndedPlay();

        testScenario.endings[0].narratives = [
            {
                when: [],
                text: '첫 번째 서술',
            },
            {
                when: [],
                text: '두 번째 서술',
            },
        ];

        expect(() => buildPlayViewV2(playData, testScenario))
            .toThrow('엔딩 TEST_END: 일치하는 서술 2개');
    });

    it('최종 플레이 상태에 따라 다른 서술을 반환한다', () => {
        const { testScenario, playData } = createEndedPlay();

        testScenario.endings[0].narratives = [
            {
                when: [
                    {
                        path: 'player.reported119',
                        op: 'EQ',
                        value: false,
                    },
                ],
                text: '신고하지 않았습니다.',
            },
            {
                when: [
                    {
                        path: 'player.reported119',
                        op: 'EQ',
                        value: true,
                    },
                ],
                text: '신고했습니다.',
            },
        ];

        const firstView = buildPlayViewV2(playData, testScenario);

        expect(firstView.ending?.description)
            .toBe('신고하지 않았습니다.');

        playData.scenarioState.player.reported119 = true;

        const secondView = buildPlayViewV2(playData, testScenario);

        expect(secondView.ending?.description)
            .toBe('신고했습니다.');
    });
});

describe('장면 narratives 호환성', () => {
    it.each([0, 1, 2])('일치하는 서술이 %i개일 때 정확히 하나를 요구한다', (count) => {
        const testScenario = structuredClone(scenario);
        testScenario.scenes[0].narratives = Array.from({ length: Math.max(1, count) }, () => ({
            when: [{ path: 'player.reported119', op: 'EQ', value: count === 0 }],
            text: '일치한 서술',
        }));
        const playData = createInitialPlayDataV2(testScenario, 1, 0);

        if (count === 1) {
            expect(buildPlayViewV2(playData, testScenario).sceneDescription).toBe('일치한 서술');
        } else {
            expect(() => buildPlayViewV2(playData, testScenario))
                .toThrow(`장면 E01: 일치하는 서술 ${count}개`);
        }
    });
});

describe('조건부 문단', () => {
    const afterReport: ConditionV2 = { path: 'player.reported119', op: 'EQ', value: true };

    function withSceneFragments(fragments: NarrativeFragmentV2[]): ScenarioV2 {
        return {
            ...scenario,
            scenes: [{ ...scenario.scenes[0], description: undefined, narratives: undefined, fragments }],
        };
    }

    it('현재 플레이에서 일치한 장면 문단을 순서대로 합치고 원문 공백을 보존한다', () => {
        const testScenario = withSceneFragments([
            { when: [], extraParagraphBreak: true },
            { when: [], text: ' 첫 문단 ' },
            { when: [afterReport], extraParagraphBreak: true },
            { when: [afterReport], text: '신고 확인' },
            { when: [], text: '끝 문단\n' },
            { when: [], extraParagraphBreak: true },
        ]);
        const playData = createInitialPlayDataV2(testScenario, 1, 0);

        expect(buildPlayViewV2(playData, testScenario).sceneDescription)
            .toBe(' 첫 문단 \n\n끝 문단\n');

        playData.scenarioState.player.reported119 = true;
        expect(buildPlayViewV2(playData, testScenario).sceneDescription)
            .toBe(' 첫 문단 \n\n\n\n신고 확인\n\n끝 문단\n');
    });

    it('일치한 장면 문단이 간격뿐이면 오류를 반환한다', () => {
        const testScenario = withSceneFragments([
            { when: [], extraParagraphBreak: true },
            { when: [afterReport], text: '신고 확인' },
        ]);
        const playData = createInitialPlayDataV2(testScenario, 1, 0);

        expect(() => buildPlayViewV2(playData, testScenario))
            .toThrow('장면 E01: 일치하는 텍스트 문단이 없습니다.');
    });

    it('엔딩은 최종 상태의 문단을 합치고 일치한 텍스트가 없으면 기본 설명을 사용한다', () => {
        const testScenario: ScenarioV2 = {
            ...scenario,
            endings: [{
                ...scenario.endings[0],
                narratives: undefined,
                fragments: [
                    { when: [], extraParagraphBreak: true },
                    { when: [afterReport], text: '신고했습니다.' },
                    { when: [afterReport], text: '구조되었습니다.' },
                ],
            }],
        };
        const playData = createInitialPlayDataV2(testScenario, 1, 0);
        playData.state = 'CLEARED';
        playData.endingId = 'TEST_END';

        expect(buildPlayViewV2(playData, testScenario).ending?.description)
            .toBe('상황이 종료되었습니다.');

        playData.scenarioState.player.reported119 = true;
        expect(buildPlayViewV2(playData, testScenario).ending?.description)
            .toBe('신고했습니다.\n\n구조되었습니다.');
    });
});
