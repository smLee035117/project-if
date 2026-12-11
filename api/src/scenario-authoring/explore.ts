import { executeActionV2 } from '../plays/action-engine-v2.js';
import { createInitialPlayDataV2 } from '../plays/play-engine-v2.js';
import { buildPlayViewV2 } from '../plays/play-view-builder-v2.js';
import type { PlayDataV2 } from '../plays/types/play-v2.js';
import type { CompiledScenario } from './compiler.js';
import { AuthoringError, locationFor } from './source.js';

type Step = { sceneId: string; actionId: string };
type ObservedOutcome = Step & { outcomeIndex: number };

export function exploreScenario(compiled: CompiledScenario, { maxStates = 256, maxDepth = 16 } = {}) {
    if (!Number.isSafeInteger(maxStates) || maxStates < 1 || !Number.isSafeInteger(maxDepth) || maxDepth < 0) {
        throw new Error('탐색 상태·깊이 한도가 올바르지 않습니다.');
    }
    const { scenario, locations } = compiled;
    const initial = createInitialPlayDataV2(scenario, 1, 1);
    const pending: ({ play: PlayDataV2; trail: Step[] } | undefined)[] = [{ play: initial, trail: [] }];
    const seen = new Set([key(initial)]);
    const endings = new Set<string>();
    const observedScenes = new Set<string>();
    const observedActions = new Map<string, Step>();
    const observedOutcomes = new Map<string, ObservedOutcome>();
    const limitsHit = new Set<'states' | 'depth'>();
    let actions = 0;

    function key(play: PlayDataV2): string {
        return JSON.stringify([play.currentStageId, play.state, play.endingId, play.storyTimeMinutes, play.scenarioState, play.timelineProgress]);
    }

    function runAt<T>(path: string, trail: Step[], execute: () => T): T {
        try {
            return execute();
        } catch (error) {
            const route = trail.map(({ sceneId, actionId }) => `${sceneId}/${actionId}`).join(' → ') || '초기 상태';
            const detail = error instanceof Error ? error.message : String(error);
            throw new AuthoringError({ code: 'PLAY_PATH', message: `${detail} 경로 ${route}`, location: locationFor(locations, path),
                context: { fieldPath: path } });
        }
    }

    for (let cursor = 0; cursor < pending.length; cursor++) {
        const { play, trail } = pending[cursor]!;
        pending[cursor] = undefined;
        const sceneIndex = scenario.scenes.findIndex(({ id }) => id === play.currentStageId);
        const scenePath = `scenes[${sceneIndex}]`;
        const view = runAt(scenePath, trail, () => buildPlayViewV2(play, scenario));
        observedScenes.add(view.currentSceneId);
        if (view.ending) {
            endings.add(view.ending.id);
            continue;
        }
        const available = view.actions.filter((action) => action.available);
        if (available.length === 0) {
            runAt(scenePath, trail, () => { throw new Error('진행 중 선택할 수 있는 행동이 없습니다.'); });
        }
        if (trail.length >= maxDepth) {
            limitsHit.add('depth');
            continue;
        }
        for (const action of available) {
            const actionIndex = scenario.scenes[sceneIndex].actions.findIndex(({ id }) => id === action.id);
            const step = { sceneId: play.currentStageId, actionId: action.id };
            const nextTrail = [...trail, step];
            const { playData } = runAt(`${scenePath}.actions[${actionIndex}]`, nextTrail,
                () => executeActionV2(play, scenario, action.id, (outcomeIndex) => {
                    const observed = { ...step, outcomeIndex };
                    observedOutcomes.set(JSON.stringify(observed), observed);
                }));
            observedActions.set(JSON.stringify(step), step);
            actions++;
            const nextKey = key(playData);
            if (seen.has(nextKey)) continue;
            if (seen.size >= maxStates) {
                limitsHit.add('states');
                continue;
            }
            seen.add(nextKey);
            pending.push({ play: playData, trail: nextTrail });
        }
    }
    const declaredActions = scenario.scenes.flatMap((scene) => scene.actions);
    const reachedEndings = [...endings].sort();
    return {
        states: seen.size, actions, endings: reachedEndings, truncated: limitsHit.size !== 0,
        limits: { maxStates, maxDepth }, limitsHit: [...limitsHit].sort(),
        coverage: {
            scenes: { checked: [...observedScenes].sort(), total: scenario.scenes.length },
            actions: { checked: [...observedActions.values()], total: declaredActions.length },
            outcomes: { checked: [...observedOutcomes.values()], total: declaredActions.reduce((count, action) => count + action.outcomes.length, 0) },
            endings: { checked: reachedEndings, total: scenario.endings.length },
        },
    };
}
