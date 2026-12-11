import { beforeAll, describe, expect, it } from 'vitest';

import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { buildPlayViewV2 } from './play-view-builder-v2.js';
import { loadScenarioV2 } from './scenario-loader-v2.js';
import { baselineVersion } from '../scenario-authoring/absence-migration.js';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import type { StateValue } from './types/play-v2.js';
import type { ConditionV2, NarrativeFragmentV2, ScenarioV2 } from './types/scenario-v2.js';

function playerIs(key: string, value: StateValue = true): ConditionV2 {
    return { path: `player.${key}`, op: 'EQ', value };
}

const north: ConditionV2 = playerIs('previousScene', 'north');
const fromElsewhere: ConditionV2 = { op: 'NOT', condition: north };

// The handoff's paragraph rules, expressed using the production scenario types.
const northFragments: NarrativeFragmentV2[] = [
    {
        when: [fromElsewhere, playerIs('southObserved')],
        text: '남쪽 계단에 연기가 올라오는 것을 이미 확인했다. 반대편 계단문 앞에 선다.',
    },
    {
        when: [fromElsewhere, playerIs('southObserved', false)],
        text: '북쪽 계단문 앞에 선다.',
    },
    {
        when: [north, playerIs('separated'), playerIs('yuraOutside'), playerIs('northRetried', false),
            playerIs('doorReported', false), playerIs('northKnown', false)],
        text: '계단문 앞에 그대로 서 있다.',
    },
    {
        when: [playerIs('northRetried', false), playerIs('doorReported')],
        text: '직원이 붙여 둔 ‘문 고장 — 반대편 계단 이용’ 안내문이 보인다.',
    },
    {
        when: [playerIs('northRetried'), fromElsewhere, playerIs('doorReported')],
        extraParagraphBreak: true,
    },
    {
        when: [playerIs('northRetried', false), playerIs('northKnown'), playerIs('northSeen')],
        text: '문이 열리지 않았던 것이 떠오른다.',
    },
    {
        when: [playerIs('northRetried', false), playerIs('northKnown'), playerIs('northSeen', false)],
        text: '북쪽 문이 열리지 않는다고 들었던 것이 떠오른다.',
    },
    {
        when: [playerIs('northRetried')],
        text: '손잡이를 움직여도 방화문이 열리지 않는다.',
    },
    {
        when: [playerIs('separated'), playerIs('yuraOutside', false)],
        text: '유라와는 떨어져 있다. 아직 밖으로 나갔는지 확인하지 못했다.',
    },
    {
        when: [playerIs('separated', false)],
        text: '유라가 곁에서 북쪽 계단문을 살핀다.',
    },
];

function rescuedFragments(baseDescription: string): NarrativeFragmentV2[] {
    return [
        { when: [], text: baseDescription },
        { when: [playerIs('exposed')], text: '기침이 가라앉지 않아 구급대원에게 연기를 마셨다고 말한다.' },
        { when: [playerIs('jeongTogether')], text: '7번 방 손님도 구조대의 도움을 받는다.' },
        {
            when: [playerIs('separated'), playerIs('yuraContact', false)],
            text: '안전한 곳에서 유라와 연락을 시도한다.',
        },
        {
            when: [playerIs('separated'), playerIs('yuraContact'), playerIs('yuraOutside')],
            text: '유라가 빌린 전화로 밖에 있다고 알려 줬던 말이 떠오른다. 안전한 곳에서 다시 만날 생각이다.',
        },
        { when: [playerIs('separated', false)], text: '유라도 곁에서 숨을 고른다.' },
        {
            when: [playerIs('separated'), playerIs('yuraContact'), playerIs('yuraOutside', false)],
            text: '유라와 통화했던 기록을 확인한다. 지금 어디에 있는지 다시 확인해야 한다.',
        },
        { when: [playerIs('otherReported')], text: '확인했던 다른 객실의 정보는 대원에게 전달했다.' },
    ];
}

function booleanCombinations(...keys: string[]): Record<string, boolean>[] {
    return keys.reduce<Record<string, boolean>[]>((rows, key) => rows.flatMap((row) => [
        { ...row, [key]: false },
        { ...row, [key]: true },
    ]), [{}]);
}

describe('부재중 조건부 문단 동등성', () => {
    let baseline: ScenarioV2;
    let converted: ScenarioV2;

    beforeAll(async () => {
        baseline = await loadScenarioV2('absence_01', baselineVersion);
        converted = {
            ...baseline,
            scenes: baseline.scenes.map((scene) => scene.id === 'north'
                ? { ...scene, description: undefined, narratives: undefined, fragments: northFragments }
                : scene),
            endings: baseline.endings.map((ending) => ending.id === 'E_RESCUED'
                ? { ...ending, narratives: undefined, fragments: rescuedFragments(ending.description) }
                : ending),
        };
        validateScenarioV2(converted);
    });

    it('north의 상태 조합 256개에서 개행을 포함한 전체 뷰가 일치한다', () => {
        const domain = booleanCombinations(
            'doorReported', 'northKnown', 'northRetried', 'northSeen', 'separated', 'southObserved', 'yuraOutside',
        ).flatMap((flags) => ['north', 'hall'].map((previousScene) => ({ ...flags, previousScene })));
        expect(domain).toHaveLength(256);

        for (const player of domain) {
            const play = createInitialPlayDataV2(baseline, 1, 1);
            play.currentStageId = 'north';
            Object.assign(play.scenarioState.player, player);
            expect(buildPlayViewV2(play, converted), JSON.stringify(player)).toEqual(buildPlayViewV2(play, baseline));
        }
    });

    it('E_RESCUED의 최종 상태 조합 64개에서 개행을 포함한 전체 뷰가 일치한다', () => {
        const domain = booleanCombinations(
            'exposed', 'jeongTogether', 'otherReported', 'separated', 'yuraContact', 'yuraOutside',
        );
        expect(domain).toHaveLength(64);

        for (const player of domain) {
            const play = createInitialPlayDataV2(baseline, 1, 1);
            play.state = 'CLEARED';
            play.endingId = 'E_RESCUED';
            Object.assign(play.scenarioState.player, player);
            expect(buildPlayViewV2(play, converted), JSON.stringify(player)).toEqual(buildPlayViewV2(play, baseline));
        }
    });
});
