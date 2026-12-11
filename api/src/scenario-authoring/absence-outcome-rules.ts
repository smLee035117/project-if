import type { StateValue } from '../plays/types/play-v2.js';
import type { ConditionV2, OutcomeEffectV2, OutcomeV2 } from '../plays/types/scenario-v2.js';

const playerIs = (key: string, value: StateValue = true): ConditionV2 => ({ path: `player.${key}`, op: 'EQ', value });
const worldIs = (key: string): ConditionV2 => ({ path: `world.${key}`, op: 'EQ', value: true });
const not = (condition: ConditionV2): ConditionV2 => ({ op: 'NOT', condition });
const all = (...conditions: ConditionV2[]): ConditionV2 => ({ op: 'AND', conditions });
const any = (...conditions: ConditionV2[]): ConditionV2 => ({ op: 'OR', conditions });

function setPlayer(key: string, value: StateValue, ...when: ConditionV2[]): OutcomeEffectV2 {
    return { type: 'SET', path: `player.${key}`, value, when };
}

const alarm = worldIs('alarm');
const visitor = worldIs('visitor');
const knowsLocation = playerIs('locationHeard');
const afterArrival: ConditionV2 = { left: { kind: 'TIME', at: 'ACTION_END' }, op: 'GTE', value: 34 };
const lateAmbient = all(not(alarm), afterArrival, not(knowsLocation));
const learnsLocation = any(lateAmbient, all(alarm, any(playerIs('staffTold'), worldIs('staffConfirmed'))));
const hearsEarlyRumor = all(visitor, not(afterArrival), not(playerIs('witnessAsked')));
const hasAmbientLocation = any(playerIs('ambientLocationHeard'), lateAmbient);
const noSource = playerIs('fireSource', 'none');

const learnedFireSource = setPlayer('fireSource', 'hearsay', any(
    lateAmbient,
    all(learnsLocation, any(noSource, playerIs('fireSource', 'rumor'))),
));
const learnedLocationFact: OutcomeEffectV2 = {
    type: 'APPEND_UNIQUE', path: 'knowledge.knownFacts', value: '1층 카페 화재에 관한 정보를 들었다.',
    when: [learnsLocation],
};
const recordMinute: OutcomeEffectV2 = {
    type: 'SET_FROM', path: 'player.minute', from: { kind: 'TIME', at: 'ACTION_END' },
};
const observeSceneChanges: OutcomeEffectV2[] = [
    setPlayer('movementSeen', true, worldIs('movement')),
    setPlayer('knowsAlarm', true, alarm),
    {
        type: 'SET_FROM', path: 'player.obs_staffConfirmed',
        from: { kind: 'STATE', at: 'ACTION_END', path: 'world.staffConfirmed' }, when: [alarm],
    },
    {
        type: 'SET_FROM', path: 'player.obs_visitor',
        from: { kind: 'STATE', at: 'ACTION_END', path: 'world.visitor' }, when: [not(alarm)],
    },
];

function departureOutcomes(text: string, when: ConditionV2[], effects: OutcomeEffectV2[]): OutcomeV2[] {
    return [
        { when: [...when, not(alarm)], resultText: text, effects, transition: { type: 'GOTO', sceneId: 'early_hall' } },
        {
            when: [...when, alarm], resultText: `${text}\n경보음이 들리기 시작한다.`, effects,
            transition: { type: 'GOTO', sceneId: 'alarm_hall' },
        },
    ];
}

// The legacy rows cover only these sources. Other values must still select no result.
const explainableSource = any(...['none', 'rumor', 'hearsay', 'witness', 'direct'].map((value) => playerIs('fireSource', value)));
const friendLearnsLocation = any(knowsLocation, hasAmbientLocation);
export const explainFireOutcomes = departureOutcomes('유라가 소지품을 챙긴다. “그래, 일단 나가자.”', [explainableSource], [
    setPlayer('friendKnows', true),
    setPlayer('mood', '수긍'),
    setPlayer('friendLocation', true, friendLearnsLocation),
    setPlayer('friendLocation', false, not(friendLearnsLocation)),
    setPlayer('friendSource', 'hearsay', hasAmbientLocation),
    {
        type: 'SET_FROM', path: 'player.friendSource',
        from: { kind: 'STATE', at: 'ACTION_END', path: 'player.fireSource' }, when: [not(hasAmbientLocation)],
    },
    setPlayer('heard', true, any(learnsLocation, hearsEarlyRumor)),
    setPlayer('fireSource', 'rumor', noSource, hearsEarlyRumor, not(learnsLocation)),
    learnedFireSource,
    setPlayer('locationHeard', true, learnsLocation),
    setPlayer('ambientLocationHeard', true, lateAmbient),
    ...observeSceneChanges,
    recordMinute,
    learnedLocationFact,
    setPlayer('previousScene', 'extra_leave_talk'),
]);

const askEffects: OutcomeEffectV2[] = [
    setPlayer('heard', true),
    setPlayer('fireSource', 'rumor', noSource, not(learnsLocation)),
    learnedFireSource,
    setPlayer('friendKnows', true, any(hasAmbientLocation, hearsEarlyRumor)),
    setPlayer('friendLocation', true, hasAmbientLocation),
    setPlayer('friendSource', 'hearsay', hasAmbientLocation),
    setPlayer('locationHeard', true, learnsLocation),
    setPlayer('ambientLocationHeard', true, lateAmbient),
    ...observeSceneChanges,
    recordMinute,
    learnedLocationFact,
    setPlayer('previousScene', 'normal_exit'),
    setPlayer('normalExitVisited', true),
    setPlayer('exitRumorOverheard', true,
        { left: { kind: 'STATE', at: 'ACTION_START', path: 'world.movement' }, op: 'EQ', value: false },
        { left: { kind: 'STATE', at: 'ACTION_START', path: 'world.rumorAvailable' }, op: 'EQ', value: true },
        { left: { kind: 'STATE', at: 'ACTION_START', path: 'player.normalExitVisited' }, op: 'EQ', value: false },
        { left: { kind: 'STATE', at: 'ACTION_START', path: 'player.heard' }, op: 'EQ', value: false },
    ),
];

export const normalExitAskOutcomes = [
    ...departureOutcomes('“1층 카페 쪽이라고 들었어요.”', [learnsLocation], askEffects),
    ...departureOutcomes('“아래에서 불 났다고 하던데요.”', [not(learnsLocation), visitor], askEffects),
    ...departureOutcomes('“어디서 불이 났다던데요. 저도 잘 모르겠어요.”', [not(learnsLocation), not(visitor)], askEffects),
];
