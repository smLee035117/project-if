
import type {
    ScenarioState,
    PlayDataV2,
    ExecuteActionResultV2,
} from './types/play-v2.js';

import type {
    ScenarioV2, SceneV2, EndingV2, OutcomeV2, DynamicDurationV2, ActionEvaluationContextV2,
} from './types/scenario-v2.js';
import { resolveSceneDescription, resolveEndingDescription } from './play-view-builder-v2.js';



import {
    evaluateConditions,
    applyOutcomeEffects,
    assertActionConditionVisibleV2,
    resolveValueReferenceV2,
} from './state-engine-v2.js';

export {
    evaluateCondition,
    evaluateConditions,
    applyEffect,
} from './state-engine-v2.js';

import {
    advanceTimeV2, advanceTimeUntilV2, scheduleRelativeEventsV2, buildScheduledTimeEventsV2, completeHandledEventsV2,
    type AppliedTimeEventV2,
} from './time-engine-v2.js';




export function selectOutcome(
    state: ScenarioState,
    outcomes: OutcomeV2[],
    context?: ActionEvaluationContextV2,
): OutcomeV2 {

    const matched: OutcomeV2[] = [];

    // 1. outcomes를 for...of로 순회
    for( const outcome of outcomes) {
    // 2. evaluateConditions()로 각 결과의 when 검사

        if(evaluateConditions(state,outcome.when,context)) {
            // 3. 조건이 참이라면 matched 배열에 추가
            matched.push(outcome);
        }



    }


    // 4. matched의 개수가 정확히 1개인지 검사
    if(matched.length !== 1) {
          throw new Error('잘못된 진행입니다.');
    }
    // 5. 선택된 outcome 반환
    const selected = matched[0];

    if (!selected) {
        throw new Error('선택된 결과가 없습니다.');
    }

    return selected;
}





function resolveDurationTarget(
    actionId: string,
    duration: DynamicDurationV2,
    context: ActionEvaluationContextV2,
) {
    const matching = duration.targets.filter(({ when }) => {
        for (const condition of when) {
            assertActionConditionVisibleV2(condition);
        }
        return evaluateConditions(context.startState, when, context);
    });
    const [selected] = matching;
    if (!selected || matching.length !== 1) {
        throw new Error(`행동 ${actionId}: 일치하는 목표 시각 규칙 ${matching.length}개`);
    }

    const { minute } = selected;
    if (typeof minute === 'number') {
        return minute;
    }
    if (minute.kind !== 'STATE' || minute.at !== 'ACTION_START' || !minute.path.startsWith('player.')) {
        throw new Error(`행동 ${actionId}: 목표 시각은 ACTION_START의 player 상태만 참조할 수 있습니다.`);
    }
    return resolveValueReferenceV2(minute, context);
}

function composeResultText(
    outcome: OutcomeV2,
    appliedEvents: AppliedTimeEventV2[],
    state: ScenarioState,
    scene: SceneV2,
    ending: EndingV2 | undefined,
): string {
    const { narrateEvents, resultText } = outcome;
    if (narrateEvents === undefined) {
        return resultText;
    }

    const requested = new Set(narrateEvents);
    const observed = appliedEvents.flatMap(({ id, observedText }) =>
        observedText !== undefined && requested.delete(id) && !resultText.includes(observedText)
            ? [observedText]
            : [],
    );
    if (observed.length === 0) {
        return resultText;
    }

    const description = ending === undefined
        ? resolveSceneDescription(scene, state)
        : resolveEndingDescription(ending, state);
    let text = resultText;
    for (const narration of observed) {
        if (!description.includes(narration) && !text.includes(narration)) {
            text = text === '' ? narration : `${text}\n${narration}`;
        }
    }
    return text;
}

export function executeActionV2(
    playData: PlayDataV2,
    scenario: ScenarioV2,
    actionId: string,
    observeOutcomeIndex?: (index: number) => void,
): ExecuteActionResultV2  {

    //현재 플레이가 PLAYING 상태인지
    if(playData.state !== 'PLAYING') {
        // 에러처리.
         throw new Error('플레이 상태가 아닙니다.');
    }

    // 플레이와 시나리오 ID 및 버전이 일치하는지
    if(playData.scenarioId !== scenario.scenarioId ||
        playData.scenarioVersion !== scenario.version
    ) {
        // 에러처리.
         throw new Error('시나리오 확인에 실패했습니다.');
    }


    // 현재 장면이 시나리오에 존재하는지
    const scene = scenario.scenes.find(
        (scene) => scene.id === playData.currentStageId
    );

    if(typeof scene === 'undefined') {
        // 에러처리.
         throw new Error('시나리오에 현재 장면이 존재하지 않습니다.');
    }


    // 요청한 행동이 현재 장면에 존재하는지

    const action = scene?.actions.find(
        (action) => action.id === actionId
    );

    if(typeof action === 'undefined') {
        // 에러처리.
         throw new Error('현재 장면에 요청한 행동이 존재하지 않습니다.');
    }

    const startContext : ActionEvaluationContextV2 = {
        startState :playData.scenarioState,
        endState : playData.scenarioState,
        startMinute : playData.storyTimeMinutes,
        endMinute :  playData.storyTimeMinutes
    };


    for (const condition of action.when) {
        assertActionConditionVisibleV2(condition);
    }

    // 행동의 when 조건을 만족하는지
    if(!evaluateConditions(playData.scenarioState,action.when,startContext) ) {
        throw new Error('행동 조건을 만족하지 않습니다.');
    }

    
    const events = [
        ...(scenario.timeEvents ?? []),
        ...buildScheduledTimeEventsV2(scenario.timeline ?? [], playData.timelineProgress),
    ];
    const timeResult = action.duration === undefined
        ? advanceTimeV2(startContext.startState, startContext.startMinute, action.durationMinutes, events)
        : advanceTimeUntilV2(
            startContext.startState,
            startContext.startMinute,
            resolveDurationTarget(action.id, action.duration, startContext),
            events,
        );

    const actionContext : ActionEvaluationContextV2 = {
         startState :playData.scenarioState,
        endState : timeResult.scenarioState,
        startMinute : playData.storyTimeMinutes,
        endMinute :  timeResult.endMinute
    };

    const outcome = selectOutcome(timeResult.scenarioState,action.outcomes,actionContext);

    // if(outcome.transition.type !== 'STAY') {
    //      throw new Error('transition type을 만족하지 않습니다.');
    // }




    let effects = outcome.effects;
    if (scenario.autoTrack !== undefined) {
        // Append the writes so the outcome and effect conditions keep their pre-effect snapshot.
        const { endMinutePath, fromScenePath } = scenario.autoTrack;
        effects = [...effects];
        if (endMinutePath !== undefined) {
            effects.push({ type: 'SET', path: endMinutePath, value: timeResult.endMinute });
        }
        if (fromScenePath !== undefined && outcome.transition.type !== 'END') {
            effects.push({ type: 'SET', path: fromScenePath, value: scene.id });
        }
    }
    const nextScenarioState = applyOutcomeEffects(actionContext, effects);


     let nextScene = scene;

     let nextEndingId = playData.endingId;
     let completedEnding: EndingV2 | undefined;

     let nextPlayState: PlayDataV2['state'] = playData.state;

    
    if (outcome.transition.type === 'GOTO') {
        const nextSceneId = outcome.transition.sceneId;

        const destination = scenario.scenes.find(
            (scene) => scene.id === nextSceneId
        );

        if (destination === undefined) {
            throw new Error('유효한 다음 장면 정보가 없습니다.');
        }

        // 1. 변경 전에 모든 위치 정보 검증
        if (destination.location !== undefined) {
            if (
                typeof destination.location !== 'string' ||
                destination.location.trim().length === 0 ||
                typeof nextScenarioState.player.location !== 'string'
            ) {
                throw new Error(
                    '장면 이동에 필요한 위치 정보가 올바르지 않습니다.',
                );
            }
        }

        // 2. 검증 완료 후 상태 변경
        nextScene = destination;

        if (nextScene.location !== undefined) {
            nextScenarioState.player.location = nextScene.location;
        }
    } else if (outcome.transition.type === 'END') {
        //throw new Error('END는 아직 구현하지 않았습니다.');

        const endingId = outcome.transition.endingId

        const ending = scenario.endings.find(
            (ending) => ending.id === endingId
        );

        if(typeof ending === 'undefined') {
            throw new Error('유효한 엔딩 정보가 없습니다.');
        }


        if(!evaluateConditions(nextScenarioState, ending.requirements)) {
            throw new Error('엔딩 조건을 만족하지 못했습니다.');
        }

        nextEndingId = endingId;
        completedEnding = ending;
        nextPlayState = ending.state;
    }


    let nextTimelineProgress = completeHandledEventsV2(
        playData.timelineProgress,
        timeResult.handledEventIds,
    );

    if (nextPlayState === 'PLAYING') {
        nextTimelineProgress = scheduleRelativeEventsV2(
            playData.scenarioState,
            nextScenarioState,
            timeResult.endMinute,
            scenario.timeline ?? [],
            nextTimelineProgress,
        );
    } else {
        nextTimelineProgress = {
            ...nextTimelineProgress,
            pending: {},
        };
    }




    const resultText = composeResultText(outcome, timeResult.appliedEvents, nextScenarioState, nextScene, completedEnding);
    observeOutcomeIndex?.(action.outcomes.indexOf(outcome));

    return {
        playData : {
            ...playData,
            currentStageId: nextScene.id,
            scenarioState: nextScenarioState,
            storyTimeMinutes: timeResult.endMinute,
            version: playData.version + 1,
            actionHistory: [
                ...(playData.actionHistory ?? []),
                {
                    sequence: playData.version + 1,
                    fromSceneId: scene.id,
                    toSceneId: nextScene.id,
                    actionId: action.id,
                    actionText: action.text,
                    resultText,
                    startedAtMinute: playData.storyTimeMinutes,
                    endedAtMinute: timeResult.endMinute,
                },
            ],
            endingId: nextEndingId,
            state: nextPlayState,
            timelineProgress: nextTimelineProgress,
        } ,
        resultText,

    };



}
