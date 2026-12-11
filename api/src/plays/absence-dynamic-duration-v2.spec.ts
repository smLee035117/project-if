import { beforeAll, describe, expect, it } from 'vitest';

import { executeActionV2 } from './action-engine-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { buildPlayViewV2 } from './play-view-builder-v2.js';
import { loadScenarioV2 } from './scenario-loader-v2.js';
import { baselineVersion } from '../scenario-authoring/absence-migration.js';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import { advanceTimeV2, buildScheduledTimeEventsV2, completeHandledEventsV2 } from './time-engine-v2.js';
import type { ActionHistoryEntryV2, PlayDataV2 } from './types/play-v2.js';
import type { PlayViewV2 } from './types/play-view-v2.js';
import type { ActionV2, ConditionV2, ScenarioV2 } from './types/scenario-v2.js';

const witnessed = ['lift', 'enter', 'yes', 'solo', 'both', 'door', 'report', 'listen', 'investigate',
    'hall', 'more', 'staff', 'more', 'search', 'new_witness', 'back'];
const returned = ['lift', 'watch', 'tell_door', 'yes', 'solo', 'both', 'listen', 'investigate', 'staff',
    'bath_continue', 'skip', 'tell', 'solo_check', 'ask', 'back'];
const groups = [
    { sceneId: 'room_return', actionId: 'sing_until', path: witnessed },
    { sceneId: 'friend_tell', actionId: 'sing_until', path: [...witnessed, 'tell'] },
    { sceneId: 'sing_loop', actionId: 'song_until', path: ['stairs', 'enter', 'no', 'solo', 'drink'] },
    { sceneId: 'extra_leave_talk', actionId: 'stay_until', path: [...returned, 'leave'] },
    { sceneId: 'solo_return', actionId: 'sing_until', path: returned },
];
type ActionGroup = (typeof groups)[number];

const periods = [{ service: false, target: 30 }, { service: true, target: 37 }];
const firstMinute = 27.5;

function startMinutes(target: number): number[] {
    return Array.from({ length: (target - firstMinute) * 4 }, (_, index) => firstMinute + index / 4);
}

function isOriginalAction(group: ActionGroup, id: string): boolean {
    return id.startsWith(`${group.actionId}_`);
}

const serviceIs = (service: boolean): ConditionV2 => ({ path: 'player.service', op: 'EQ', value: service });

function collapseGroup(actions: ActionV2[], group: ActionGroup): ActionV2[] {
    const originals = actions.filter((action) => isOriginalAction(group, action.id));
    expect(originals).toHaveLength(48);
    const [first] = originals;
    for (const action of originals) {
        expect(action.text).toBe(first.text);
        expect(action.outcomes).toStrictEqual(first.outcomes);
    }

    const replacement: ActionV2 = {
        id: group.actionId,
        text: first.text,
        when: [
            { path: 'player.expired', op: 'EQ', value: false },
            {
                op: 'OR',
                conditions: periods.map(({ service, target }) => ({
                    op: 'AND',
                    conditions: [serviceIs(service), {
                        op: 'OR',
                        conditions: startMinutes(target).map((value) => ({ path: 'player.minute', op: 'EQ', value })),
                    }],
                })),
            },
        ],
        duration: {
            kind: 'UNTIL',
            targets: periods.map(({ service, target }) => ({ when: [serviceIs(service)], minute: target })),
        },
        outcomes: first.outcomes,
    };
    return actions.flatMap((action) => action === first ? [replacement] : isOriginalAction(group, action.id) ? [] : [action]);
}

function normalizeHistory(history: ActionHistoryEntryV2[]): ActionHistoryEntryV2[] {
    return history.map((entry) => {
        const group = groups.find(({ sceneId }) => sceneId === entry.fromSceneId);
        return group && isOriginalAction(group, entry.actionId) ? { ...entry, actionId: group.actionId } : entry;
    });
}

function normalizeView(view: PlayViewV2): PlayViewV2 {
    const group = groups.find(({ sceneId }) => sceneId === view.currentSceneId);
    const actions = group ? view.actions.flatMap((action) => {
        if (action.id === group.actionId || isOriginalAction(group, action.id)) {
            return action.available ? [{ ...action, id: group.actionId }] : [];
        }
        return [action];
    }) : view.actions;
    return {
        ...view,
        actions,
        ...(view.actionHistory && { actionHistory: normalizeHistory(view.actionHistory) }),
    };
}

describe('부재중 시간별 행동을 동적 소요시간으로 변환', () => {
    let baseline: ScenarioV2;
    let converted: ScenarioV2;

    beforeAll(async () => {
        baseline = await loadScenarioV2('absence_01', baselineVersion);
        converted = {
            ...baseline,
            scenes: baseline.scenes.map((scene) => {
                const group = groups.find(({ sceneId }) => sceneId === scene.id);
                return group ? { ...scene, actions: collapseGroup(scene.actions, group) } : scene;
            }),
        };
        validateScenarioV2(converted);
    });

    function matchAction(play: PlayDataV2, key: string): string {
        const matches = buildPlayViewV2(play, baseline).actions.filter((action) => action.available &&
            (action.id === key || action.id.startsWith(`${key}_`)));
        expect(matches, `${play.currentStageId}/${key} at ${play.storyTimeMinutes}`).toHaveLength(1);
        return matches[0].id;
    }

    function playAt(play: PlayDataV2, sceneId: string, minute: number): PlayDataV2 {
        const events = [...(baseline.timeEvents ?? []), ...buildScheduledTimeEventsV2(baseline.timeline ?? [], play.timelineProgress)];
        const elapsed = Math.max(0, minute - play.storyTimeMinutes);
        const { scenarioState, handledEventIds } = advanceTimeV2(play.scenarioState, play.storyTimeMinutes, elapsed, events);
        scenarioState.player.minute = minute;
        return {
            ...play, currentStageId: sceneId, storyTimeMinutes: minute, scenarioState,
            timelineProgress: completeHandledEventsV2(play.timelineProgress, handledEventIds),
        };
    }

    function compareViews(original: PlayDataV2, replacement: PlayDataV2): void {
        expect(normalizeView(buildPlayViewV2(replacement, converted)))
            .toStrictEqual(normalizeView(buildPlayViewV2(original, baseline)));
    }

    function compareAction(original: PlayDataV2, replacement: PlayDataV2, oldId: string, newId: string) {
        const before = executeActionV2(original, baseline, oldId);
        const after = executeActionV2(replacement, converted, newId);
        expect(after, `${original.currentStageId}/${oldId} at ${original.storyTimeMinutes}`).toStrictEqual({
            ...before,
            playData: { ...before.playData, actionHistory: normalizeHistory(before.playData.actionHistory ?? []) },
        });
        compareViews(before.playData, after.playData);
        return { original: before.playData, replacement: after.playData };
    }

    it.each(groups)('$sceneId에서 고정 시간 행동 48개와 시간 경계의 선택지를 비교한다', (group) => {
        for (const { service, target } of periods) {
            let seed = createInitialPlayDataV2(baseline, 1, 1);
            for (const key of ['stairs', 'enter', service ? 'yes' : 'no', 'solo']) {
                seed = executeActionV2(seed, baseline, matchAction(seed, key)).playData;
            }

            for (const minute of startMinutes(target)) {
                const play = playAt(seed, group.sceneId, minute);
                const oldId = matchAction(play, group.actionId);
                expect(oldId).toBe(`${group.actionId}_${Number(service)}_${(target - minute) * 4}`);
                compareViews(play, play);
                const { replacement } = compareAction(play, play, oldId, group.actionId);
                expect(replacement.storyTimeMinutes).toBe(target);
            }

            for (const minute of [27.49, 27.51, target - 0.01, target, target + 0.01]) {
                const play = playAt(seed, group.sceneId, minute);
                compareViews(play, play);
                const action = buildPlayViewV2(play, converted).actions.find(({ id }) => id === group.actionId);
                expect(action?.available, `${group.sceneId} at ${minute}`).toBe(false);
            }
            const expired = playAt(seed, group.sceneId, firstMinute);
            expired.scenarioState.player.expired = true;
            compareViews(expired, expired);
            expect(buildPlayViewV2(expired, converted).actions.find(({ id }) => id === group.actionId)?.available).toBe(false);
        }
    });

    it.each(groups)('$sceneId의 실제 도달 경로에서 상태·이력·뷰를 비교한다', (group) => {
        const start = createInitialPlayDataV2(baseline, 1, 1);
        let original = start;
        let replacement = structuredClone(start);
        for (const key of group.path) {
            const id = matchAction(original, key);
            ({ original, replacement } = compareAction(original, replacement, id, id));
        }

        expect(original.currentStageId).toBe(group.sceneId);
        expect(original.scenarioState.player.minute).toBe(original.storyTimeMinutes);
        const { replacement: finished } = compareAction(original, replacement, matchAction(original, group.actionId), group.actionId);
        expect(finished.storyTimeMinutes).toBe(original.scenarioState.player.service ? 37 : 30);
    });
});
