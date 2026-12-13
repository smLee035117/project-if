import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import type { ScenarioV2 } from './types/scenario-v2.js';

describe('validateScenarioV2', () => {
    it('정상적인 V2 시나리오를 통과시킨다', () => {

        const filePath = resolve(
            process.cwd(),
            '..',
            'data',
            'office_fire_01.json',
        );

        const jsonText = readFileSync(filePath, 'utf-8');
        const scenario: unknown = JSON.parse(jsonText);

        expect(() => validateScenarioV2(scenario)).not.toThrow();
    });

    it('위치가 있는 장면을 쓰면서 초기 위치가 없으면 거부한다', () => {
        const scenario = loadTestScenario();
        scenario.scenes[0].location = 'HOME_LIVING';

        expect(() => validateScenarioV2(scenario)).not.toThrow();

        delete scenario.initialState.player.location;

        expect(() => validateScenarioV2(scenario))
            .toThrow('initialState.player.location');
    });


    function loadTestScenario(): ScenarioV2 {
        return {
            schemaVersion: 2,
            scenarioId: 'validator_test_01',
            version: '1.0.0',
            title: 'Validator 테스트',
            initialSceneId: 'E01',

            initialState: {
                world: {
                    fireFloor: 10,
                    insideSmoke: false,
                },
                player: {
                    location: 'HOME_LIVING',
                    reported119: false,
                },
                knowledge: {
                    knownFacts: ['alarm_heard'],
                },
            },

            scenes: [
                {
                    id: 'E01',
                    description: '테스트 장면입니다.',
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
                                    effects: [
                                        {
                                            type: 'SET',
                                            path: 'player.reported119',
                                            value: true,
                                        },
                                    ],
                                    transition: {
                                        type: 'STAY',
                                    },
                                },
                            ],
                        },
                    ],
                },
            ],

            endings: [
                {
                    id: 'TEST_DONE',
                    state: 'CLEARED',
                    title: '테스트 종료',
                    description: '검증용 엔딩입니다.',
                    requirements: [],
                },
            ],
        };
    }


    it('존재하지 않는 상태 경로를 거부한다', () => {
        const scenario = loadTestScenario();

        validateScenarioV2(scenario);

        scenario.scenes[0].actions[0].when[0] = {
            path: 'player.ggoggo',
            op: 'EQ',
            value: false,
        };
        expect(() => validateScenarioV2(scenario)).toThrow();

    });

    it('effects 값의 자료형이 다르면 거부한다', () => {
        const scenario = loadTestScenario();

        validateScenarioV2(scenario);

        const effect = scenario.scenes[0].actions[0].outcomes[0].effects[0];

        if (!effect) {
            throw new Error('테스트할 effect가 없습니다.');
        }

        scenario.scenes[0].actions[0].outcomes[0].effects[0] = {
            type: 'SET',
            path: 'player.reported119',
            value: 'invalid',
        };

        expect(() => validateScenarioV2(scenario))
            .toThrow('값 형식이 다릅니다.');
    });


    it('존재하지 않는 GOTO 장면을 거부한다', () => {
        const scenario = loadTestScenario();

        validateScenarioV2(scenario);

        scenario.scenes[0].actions[0].outcomes[0].transition = {
            type: 'GOTO',
            sceneId: 'NOT_FOUND',
        };

        expect(() => validateScenarioV2(scenario))
            .toThrow('해당하는 장면이 없습니다.');
    });


    it('NEQ 조건 연산자를 허용한다', () => {
        const scenario = loadTestScenario() as ScenarioV2;

        scenario.scenes[0].actions[0].when[0].op = 'NEQ';

        expect(() => validateScenarioV2(scenario)).not.toThrow();
    });



    it('숫자 비교 조건을 허용한다', () => {
        const data = loadTestScenario();
        validateScenarioV2(data);

        data.scenes[0].actions[0].outcomes[0].when = [{
            path: 'world.fireFloor',
            op: 'GT',
            value: 5,
        }];

        expect(() => validateScenarioV2(data)).not.toThrow();
    });

    it('숫자 비교에 문자열을 사용하면 거부한다', () => {
        const data = loadTestScenario();
        validateScenarioV2(data);

        data.scenes[0].actions[0].outcomes[0].when = [{
            path: 'world.fireFloor',
            op: 'GT',
            value: '5',
        }];

        expect(() => validateScenarioV2(data)).toThrow();
    });

    it('action.when에서 비공개 world 상태를 사용하면 거부한다', () => {
        const data = loadTestScenario();
        validateScenarioV2(data);

        data.scenes[0].actions[0].when = [{
            path: 'world.fireFloor',
            op: 'GT',
            value: 5,
        }];

        expect(() => validateScenarioV2(data))
            .toThrow('비공개 world 상태를 행동 실행 조건에 사용할 수 없습니다.');
    });



    it('정상적인 INCLUDES 조건을 허용한다', () => {
        const scenario = loadTestScenario();

        validateScenarioV2(scenario);

        scenario.scenes[0].actions[0].when = [{
            path: 'knowledge.knownFacts',
            op: 'INCLUDES',
            value: 'alarm_heard',
        }];

        expect(() => validateScenarioV2(scenario)).not.toThrow();
    });

    it('INCLUDES 비교값이 숫자이면 거부한다', () => {
        const scenario = loadTestScenario();

        validateScenarioV2(scenario);

        scenario.scenes[0].actions[0].when = [{
            path: 'knowledge.knownFacts',
            op: 'INCLUDES',
            value: 123,
        }];

        expect(() => validateScenarioV2(scenario)).toThrow();
    });

    it('배열이 아닌 경로에 INCLUDES를 사용하면 거부한다', () => {
        const scenario = loadTestScenario();

        validateScenarioV2(scenario);

        scenario.scenes[0].actions[0].when = [{
            path: 'player.reported119',
            op: 'INCLUDES',
            value: 'alarm_heard',
        }];

        expect(() => validateScenarioV2(scenario)).toThrow();
    });



    // 신규 EffectV2 검증 테스트
    function validateWithEffect(effect: unknown): void {
        const scenario = loadTestScenario() as ScenarioV2;
        const outcome = scenario.scenes[0]?.actions[0]?.outcomes[0];

        if (!outcome) {
            throw new Error('테스트용 outcome이 없습니다.');
        }

        outcome.effects = [
            effect as (typeof outcome.effects)[number],
        ];

        validateScenarioV2(scenario);
    }

    it('ADD 숫자 효과를 허용한다', () => {
        expect(() => validateWithEffect({
            type: 'ADD',
            path: 'world.fireFloor',
            value: 2,
        })).not.toThrow();
    });

    it('ADD 대상이 숫자가 아니면 거부한다', () => {
        expect(() => validateWithEffect({
            type: 'ADD',
            path: 'player.reported119',
            value: 1,
        })).toThrow();
    });

    it('ADD 변경값이 숫자가 아니면 거부한다', () => {
        expect(() => validateWithEffect({
            type: 'ADD',
            path: 'world.fireFloor',
            value: '2',
        })).toThrow();
    });

    it('APPEND_UNIQUE 효과를 허용한다', () => {
        expect(() => validateWithEffect({
            type: 'APPEND_UNIQUE',
            path: 'knowledge.knownFacts',
            value: 'smoke_seen',
        })).not.toThrow();
    });

    it('REMOVE 효과를 허용한다', () => {
        expect(() => validateWithEffect({
            type: 'REMOVE',
            path: 'knowledge.knownFacts',
            value: 'alarm_heard',
        })).not.toThrow();
    });

    it('APPEND_UNIQUE의 잘못된 경로를 거부한다', () => {
        expect(() => validateWithEffect({
            type: 'APPEND_UNIQUE',
            path: 'player.location',
            value: 'smoke_seen',
        })).toThrow();
    });

    it('REMOVE의 숫자 값을 거부한다', () => {
        expect(() => validateWithEffect({
            type: 'REMOVE',
            path: 'knowledge.knownFacts',
            value: 123,
        })).toThrow();
    });

    it('지원하지 않는 효과 연산자를 거부한다', () => {
        expect(() => validateWithEffect({
            type: 'MULTIPLY',
            path: 'world.fireFloor',
            value: 2,
        })).toThrow();
    });



    describe('조건부 효과 검증', () => {
        it.each([
            { when: null, error: 'effects[0].when은 배열' },
            { when: {}, error: 'effects[0].when은 배열' },
            { when: [null], error: 'effects[0].when[0]는 객체' },
            {
                when: [{ path: 'world.fireFloor', op: 'EQ', value: '10' }],
                error: 'effects[0].when[0]의 값 형식',
            },
            {
                when: [{ op: 'NOT', condition: { path: 'player.missing', op: 'EQ', value: true } }],
                error: '존재하지 않는 값',
            },
            {
                when: [{ left: { kind: 'TIME', at: 'NOW' }, op: 'GT', value: 0 }],
                error: 'effects[0].when[0].left.at',
            },
        ])('잘못된 조건을 거부한다 ($error)', ({ when, error }) => {
            expect(() => validateWithEffect({ type: 'ADD', path: 'world.fireFloor', value: 1, when }))
                .toThrow(error);
        });

        it('조건이 거짓이어도 효과 자체를 검증한다', () => {
            expect(() => validateWithEffect({
                type: 'ADD', path: 'player.reported119', value: 1,
                when: [{ path: 'player.reported119', op: 'EQ', value: true }],
            })).toThrow('ADD 대상은 숫자');
        });

        const effects = [{ type: 'SET', path: 'world.insideSmoke', value: true, when: [] }];
        it.each([
            { timeEvents: [{ id: 'legacy', atMinute: 1, when: [], effects }] },
            { timeline: [{ eventId: 'absolute', description: '절대 사건', atMinute: 1, when: [], effects }] },
            { timeline: [{
                eventId: 'relative', description: '상대 사건', effects,
                after: {
                    trigger: 'WHEN_BECOMES_TRUE', delayMinutes: 1,
                    when: [{ path: 'player.reported119', op: 'EQ', value: true }],
                },
            }] },
        ])('시간 사건의 효과는 자체 조건을 거부한다 (%j)', (events) => {
            expect(() => validateScenarioV2({ ...loadTestScenario(), ...events }))
                .toThrow('effects[0].when은 행동 결과의 효과에만');
        });
    });

    // 시간 이벤트 검증용 시나리오
    function createTimeEventScenario(): ScenarioV2 {
        const scenario = loadTestScenario() as ScenarioV2;

        scenario.timeEvents = [
            {
                id: 'SMOKE_SPREAD',
                atMinute: 3,
                when: [
                    {
                        path: 'world.insideSmoke',
                        op: 'EQ',
                        value: false,
                    },
                ],
                effects: [
                    {
                        type: 'SET',
                        path: 'world.insideSmoke',
                        value: true,
                    },
                ],
            },
        ];

        return scenario;
    }

    it('정상적인 시간 이벤트를 허용한다', () => {
        const scenario = createTimeEventScenario();

        expect(() => validateScenarioV2(scenario)).not.toThrow();
    });

    it('timeEvents가 빈 배열이어도 허용한다', () => {
        const scenario = createTimeEventScenario();
        scenario.timeEvents = [];

        expect(() => validateScenarioV2(scenario)).not.toThrow();
    });

    it('timeEvents가 배열이 아니면 거부한다', () => {
        const scenario = {
            ...createTimeEventScenario(),
            timeEvents: 'invalid',
        };

        expect(() => validateScenarioV2(scenario))
            .toThrow('timeEvents는 배열이어야 합니다.');
    });

    it('시간 이벤트 ID가 중복되면 거부한다', () => {
        const scenario = createTimeEventScenario();

        scenario.timeEvents!.push({
            id: 'SMOKE_SPREAD',
            atMinute: 5,
            when: [],
            effects: [
                {
                    type: 'SET',
                    path: 'world.insideSmoke',
                    value: true,
                },
            ],
        });

        expect(() => validateScenarioV2(scenario))
            .toThrow('id가 중복되었습니다.');
    });

    it('0분에 발생하는 이벤트를 거부한다', () => {
        const scenario = createTimeEventScenario();

        scenario.timeEvents![0]!.atMinute = 0;

        expect(() => validateScenarioV2(scenario))
            .toThrow('atMinute가 올바르지 않습니다.');
    });

    it('무한대 시간값을 거부한다', () => {
        const scenario = createTimeEventScenario();

        scenario.timeEvents![0]!.atMinute = Infinity;

        expect(() => validateScenarioV2(scenario))
            .toThrow('atMinute가 올바르지 않습니다.');
    });

    it('존재하지 않는 상태 조건을 거부한다', () => {
        const scenario = createTimeEventScenario();

        scenario.timeEvents![0]!.when = [
            {
                path: 'world.notFound',
                op: 'EQ',
                value: true,
            },
        ];

        expect(() => validateScenarioV2(scenario)).toThrow();
    });

    it('시간 이벤트의 효과 자료형이 다르면 거부한다', () => {
        const scenario = createTimeEventScenario();

        scenario.timeEvents![0]!.effects = [
            {
                type: 'SET',
                path: 'world.insideSmoke',
                value: 123,
            },
        ];

        expect(() => validateScenarioV2(scenario))
            .toThrow('값 형식이 다릅니다.');
    });

    it('시간 이벤트가 knownFacts를 직접 변경하면 거부한다', () => {
        const scenario = createTimeEventScenario();

        scenario.timeEvents![0]!.effects = [
            {
                type: 'APPEND_UNIQUE',
                path: 'knowledge.knownFacts',
                value: 'smoke_seen',
            },
        ];

        expect(() => validateScenarioV2(scenario))
            .toThrow('지식 정보를 직접 변경할 수 없습니다.');
    });

    it('동일 시각에 서로 다른 이벤트가 발생하는 것은 허용한다', () => {
        const scenario = createTimeEventScenario();

        scenario.timeEvents!.push({
            id: 'DANGER_INCREASE',
            atMinute: 3,
            when: [],
            effects: [
                {
                    type: 'ADD',
                    path: 'world.fireFloor',
                    value: 1,
                },
            ],
        });

        expect(() => validateScenarioV2(scenario)).not.toThrow();
    });


    it('장면 ID가 중복되면 거부한다', () => {
        const scenario = loadTestScenario() as ScenarioV2;

        const duplicateScene = structuredClone(scenario.scenes[0]!);
        scenario.scenes.push(duplicateScene);

        expect(() => validateScenarioV2(scenario))
            .toThrow('scenes[1].id가 중복되었습니다.');
    });

    it('동일 장면에서 행동 ID가 중복되면 거부한다', () => {
        const scenario = loadTestScenario() as ScenarioV2;

        const duplicateAction = structuredClone(
            scenario.scenes[0]!.actions[0]!,
        );

        scenario.scenes[0]!.actions.push(duplicateAction);

        expect(() => validateScenarioV2(scenario))
            .toThrow('scenes[0].actions[1].id가 중복되었습니다.');
    });



    describe('Ending narratives 검증', () => {
        function createScenario(narratives: unknown) {
            const scenario = loadTestScenario();

            return {
                ...scenario,
                endings: [
                    {
                        ...scenario.endings[0],
                        narratives,
                    },
                ],
            };
        }

        it('정상적인 Ending narratives를 허용한다', () => {
            const scenario = createScenario([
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
            ]);

            expect(() => validateScenarioV2(scenario))
                .not.toThrow();
        });

        it('narratives가 배열이 아니면 거부한다', () => {
            const scenario = createScenario('invalid');

            expect(() => validateScenarioV2(scenario))
                .toThrow('endings[0].narratives');
        });

        it('narratives가 빈 배열이면 거부한다', () => {
            const scenario = createScenario([]);

            expect(() => validateScenarioV2(scenario))
                .toThrow('endings[0].narratives');
        });

        it('narrative가 객체가 아니면 거부한다', () => {
            const scenario = createScenario([null]);

            expect(() => validateScenarioV2(scenario))
                .toThrow('endings[0].narratives[0]');
        });

        it('text가 빈 문자열이면 거부한다', () => {
            const scenario = createScenario([
                {
                    when: [],
                    text: '',
                },
            ]);

            expect(() => validateScenarioV2(scenario))
                .toThrow('endings[0].narratives[0].text');
        });

        it('when이 배열이 아니면 거부한다', () => {
            const scenario = createScenario([
                {
                    when: 'invalid',
                    text: '테스트 서술',
                },
            ]);

            expect(() => validateScenarioV2(scenario))
                .toThrow('endings[0].narratives[0].when');
        });

        it('존재하지 않는 상태 경로를 거부한다', () => {
            const scenario = createScenario([
                {
                    when: [
                        {
                            path: 'player.notFound',
                            op: 'EQ',
                            value: true,
                        },
                    ],
                    text: '테스트 서술',
                },
            ]);

            expect(() => validateScenarioV2(scenario))
                .toThrow();
        });
    });

    describe.each(['scenes', 'endings'] as const)('%s의 fragments 검증', (collection) => {
        function withFragments(fragments: unknown, overrides = {}) {
            const scenario = loadTestScenario();
            return {
                ...scenario,
                [collection]: [{
                    ...scenario[collection][0],
                    ...(collection === 'scenes' ? { description: undefined } : {}),
                    fragments,
                    ...overrides,
                }],
            };
        }

        it('관찰 상태 조건과 명시적인 문단 간격을 허용한다', () => {
            const scenario = withFragments([
                { when: [], text: '첫 문단' },
                { when: [], extraParagraphBreak: true },
                {
                    when: [{ path: 'knowledge.knownFacts', op: 'INCLUDES', value: 'alarm_heard' }],
                    text: '  둘째 문단\n',
                },
            ]);

            expect(() => validateScenarioV2(scenario)).not.toThrow();
        });

        it.each([
            { fragments: null, error: 'fragments' },
            { fragments: [], error: 'fragments' },
            { fragments: [null], error: 'fragments[0]' },
            { fragments: [{ when: [], text: '' }], error: 'fragments[0].text' },
            { fragments: [{ when: [], text: ' \n\t' }], error: 'fragments[0].text' },
            { fragments: [{ text: '본문' }], error: 'fragments[0].when' },
            { fragments: [{ when: {}, text: '본문' }], error: 'fragments[0].when' },
            { fragments: [{ when: [], extraParagraphBreak: false }], error: 'fragments[0].extraParagraphBreak' },
            { fragments: [{ when: [], extraParagraphBreak: true, text: '본문' }], error: 'fragments[0].extraParagraphBreak' },
            { fragments: [{ when: [], extraParagraphBreak: true }], error: 'fragments에는 text' },
        ])('잘못된 문단을 거부한다 ($error)', ({ fragments, error }) => {
            expect(() => validateScenarioV2(withFragments(fragments)))
                .toThrow(`${collection}[0].${error}`);
        });

        it.each([
            { condition: { path: 'player.missing', op: 'EQ', value: true }, error: '존재하지 않는 값' },
            { condition: { path: 'player.reported119', op: 'EQ', value: 'true' }, error: '값 형식이 다릅니다' },
            {
                condition: {
                    op: 'NOT',
                    condition: { path: 'world.insideSmoke', op: 'EQ', value: true },
                },
                error: '비공개 world 상태',
            },
            {
                condition: { left: { kind: 'TIME', at: 'ACTION_END' }, op: 'GT', value: 0 },
                error: '행동 평가 참조',
            },
        ])('잘못된 문단 조건을 거부한다 ($error)', ({ condition, error }) => {
            expect(() => validateScenarioV2(withFragments([{ when: [condition], text: '본문' }])))
                .toThrow(error);
        });

        it('fragments와 narratives를 함께 지정하면 거부한다', () => {
            const paragraphs = [{ when: [], text: '본문' }];
            const scenario = withFragments(paragraphs, { narratives: paragraphs });

            expect(() => validateScenarioV2(scenario)).toThrow('fragments와 narratives');
        });
    });

    it('장면 fragments와 기본 설명을 함께 지정하면 거부한다', () => {
        const scenario = loadTestScenario();
        const scenes = [{ ...scenario.scenes[0], fragments: [{ when: [], text: '본문' }] }];

        expect(() => validateScenarioV2({ ...scenario, scenes }))
            .toThrow('scenes[0].fragments와 description');
    });

    it('엔딩 fragments에도 기본 설명이 필요하다', () => {
        const scenario = loadTestScenario();
        const endings = [{
            ...scenario.endings[0],
            description: undefined,
            fragments: [{ when: [], text: '본문' }],
        }];

        expect(() => validateScenarioV2({ ...scenario, endings }))
            .toThrow('endings[0].description');
    });

    describe('시간 정밀도 검증', () => {
        it('소수점 둘째 자리까지의 행동 시간을 허용한다', () => {
            const scenario = loadTestScenario();

            scenario.scenes[0].actions[0].durationMinutes = 0.35;

            expect(() => validateScenarioV2(scenario))
                .not.toThrow();
        });

        it('소수점 셋째 자리 이상의 행동 시간을 거부한다', () => {
            const scenario = loadTestScenario();

            scenario.scenes[0].actions[0].durationMinutes = 0.123;

            expect(() => validateScenarioV2(scenario))
                .toThrow('durationMinutes가 올바르지 않습니다.');
        });

        it('0분의 행동 시간을 허용한다', () => {
            const scenario = loadTestScenario();

            scenario.scenes[0].actions[0].durationMinutes = 0;

            expect(() => validateScenarioV2(scenario))
                .not.toThrow();
        });

        it('소수점 셋째 자리 이상의 TimeEvent 시각을 거부한다', () => {
            const scenario = createTimeEventScenario();

            scenario.timeEvents![0].atMinute = 3.125;

            expect(() => validateScenarioV2(scenario))
                .toThrow('atMinute가 올바르지 않습니다.');
        });

        it('소수점 셋째 자리 이상의 절대 Timeline 시각을 거부한다', () => {
            const scenario = loadTestScenario();

            scenario.timeline = [
                {
                    eventId: 'PRECISION_TEST',
                    description: '시간 정밀도 테스트',
                    atMinute: 3.125,
                    when: [],
                    effects: [
                        {
                            type: 'SET',
                            path: 'world.insideSmoke',
                            value: true,
                        },
                    ],
                },
            ];

            expect(() => validateScenarioV2(scenario))
                .toThrow('atMinute가 올바르지 않습니다.');
        });

        it('소수점 셋째 자리 이상의 상대 Timeline 시간을 거부한다', () => {
            const scenario = loadTestScenario();

            scenario.timeline = [
                {
                    eventId: 'RELATIVE_PRECISION_TEST',
                    description: '상대 시간 정밀도 테스트',
                    after: {
                        trigger: 'WHEN_BECOMES_TRUE',
                        delayMinutes: 0.001,
                        when: [
                            {
                                path: 'player.reported119',
                                op: 'EQ',
                                value: true,
                            },
                        ],
                    },
                    effects: [
                        {
                            type: 'SET',
                            path: 'world.insideSmoke',
                            value: true,
                        },
                    ],
                },
            ];

            expect(() => validateScenarioV2(scenario))
                .toThrow('delayMinutes가 올바르지 않습니다.');
        });
    });


    describe('timeline 검증', () => {
        function createScenario() {
            const scenario = loadTestScenario();

            scenario.timeline = [
                {
                    eventId: 'ABSOLUTE_EVENT',
                    description: '3분 후 발생',
                    atMinute: 3,
                    when: [],
                    effects: [
                        {
                            type: 'SET',
                            path: 'world.insideSmoke',
                            value: true,
                        },
                    ],
                },
                {
                    eventId: 'RELATIVE_EVENT',
                    description: '신고 후 7분 뒤 발생',
                    after: {
                        trigger: 'WHEN_BECOMES_TRUE',
                        delayMinutes: 7,
                        when: [
                            {
                                path: 'player.reported119',
                                op: 'EQ',
                                value: true,
                            },
                        ],
                    },
                    effects: [
                        {
                            type: 'SET',
                            path: 'world.insideSmoke',
                            value: true,
                        },
                    ],
                },
            ];

            return scenario;
        }

        it('절대·상대 시간 이벤트를 허용한다', () => {
            expect(() =>
                validateScenarioV2(createScenario())
            ).not.toThrow();
        });

        it('동일한 이벤트 ID를 거부한다', () => {
            const scenario = createScenario();

            scenario.timeline![1]!.eventId = 'ABSOLUTE_EVENT';

            expect(() =>
                validateScenarioV2(scenario)
            ).toThrow('eventId가 중복되었습니다.');
        });

        it('절대·상대 시간을 동시에 지정하면 거부한다', () => {
            const scenario = createScenario();

            const invalid = {
                ...scenario,
                timeline: [
                    {
                        ...scenario.timeline![0],
                        after: {
                            trigger: 'WHEN_BECOMES_TRUE',
                            delayMinutes: 7,
                            when: [],
                        },
                    },
                ],
            };

            expect(() =>
                validateScenarioV2(invalid)
            ).toThrow('시간 설정이 올바르지 않습니다.');
        });

        it('상대 시간의 지연 시간이 0이면 거부한다', () => {
            const scenario = createScenario();

            const invalid = {
                ...scenario,
                timeline: [
                    {
                        ...scenario.timeline![1],
                        after: {
                            trigger: 'WHEN_BECOMES_TRUE',
                            delayMinutes: 0,
                            when: [],
                        },
                    },
                ],
            };

            expect(() =>
                validateScenarioV2(invalid)
            ).toThrow('delayMinutes가 올바르지 않습니다.');
        });
    });


});
