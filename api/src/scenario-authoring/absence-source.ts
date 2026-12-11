import { createHash } from 'node:crypto';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify } from 'yaml';

import type { ActionV2, ConditionV2, OutcomeV2, ScenarioV2 } from '../plays/types/scenario-v2.js';
import { groupBy } from './absence-transforms.js';

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCondition(value: Record<string, unknown>): boolean {
    return typeof value.op === 'string';
}

function shortHash(value: string): string {
    return createHash('sha256').update(value).digest('hex').slice(0, 10);
}

function identifier(value: string): string {
    return value.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toLowerCase();
}

function conditionName(condition: ConditionV2, key: string): string {
    function describe(predicate: ConditionV2, level: number): string {
        if ('path' in predicate || 'left' in predicate) {
            const operand = 'path' in predicate ? predicate.path :
                `${predicate.left.at === 'ACTION_START' ? 'start' : 'end'}_${predicate.left.kind === 'TIME' ? 'minute' : predicate.left.path}`;
            const comparison = typeof predicate.value === 'object' ? '' : `_${predicate.op}_${predicate.value}`;
            return `${operand}${comparison}`;
        }
        const children = predicate.op === 'NOT' ? [predicate.condition] : predicate.conditions;
        return [predicate.op, ...(level ? children.slice(0, 2).map((child) => describe(child, level - 1)) : [])].join('_');
    }
    return `${identifier(describe(condition, 2)).slice(0, 56)}_${shortHash(key)}`;
}

function authoredOutcome(outcome: OutcomeV2) {
    const { resultText, transition, ...rest } = outcome;
    return { ...(resultText !== '' && { text: resultText }), ...rest,
        ...(transition.type === 'GOTO' && { goto: transition.sceneId }),
        ...(transition.type === 'END' && { end: transition.endingId }) };
}

function authoredAction(action: ActionV2) {
    const { id, text, duration, durationMinutes, when, outcomes } = action;
    const prefix = outcomes[0].effects;
    const mismatch = prefix.findIndex((entry, index) => outcomes.some(({ effects }) => JSON.stringify(effects[index]) !== JSON.stringify(entry)));
    const common = mismatch === -1 ? prefix : prefix.slice(0, mismatch);
    return { id, text, when, duration: duration ? { until: duration.targets } : durationMinutes,
        ...(common.length > 0 && outcomes.length > 1 && { effects: common }),
        outcomes: outcomes.map((outcome) => authoredOutcome(outcomes.length > 1
            ? { ...outcome, effects: outcome.effects.slice(common.length) } : outcome)) };
}

const outcomePlacements = new Map([
    ['check9/call', 'call_for_rescue_from_9'], ['wait9/call', 'call_for_rescue_from_9'],
    ['check7/call', 'call_for_rescue_from_7'], ['wait7/call', 'call_for_rescue_from_7'],
    ['normal_counter/ask', 'ask_counter_about_fire'], ['normal_counter/ask_known', 'ask_counter_about_fire'],
]);

export async function writeAbsenceSource(scenario: ScenarioV2, directory: string) {
    await mkdir(directory);
    const { schemaVersion: _schema, initialState, scenes, endings, timeEvents, timeline, ...header } = scenario;
    const outcomeSets = new Map<string, ReturnType<typeof authoredOutcome>[]>();
    const authored = scenes.map(({ actions, ...scene }) => ({ ...scene, actions: actions.map((action) => {
        const authored = authoredAction(action);
        const name = outcomePlacements.get(`${scene.id}/${action.id}`);
        if (!name) return authored;
        const outcomes = action.outcomes.map(authoredOutcome);
        const earlier = outcomeSets.get(name);
        if (earlier && JSON.stringify(earlier) !== JSON.stringify(outcomes)) {
            throw new Error(`Outcome set ${name} differs in ${scene.id}/${action.id}`);
        }
        outcomeSets.set(name, outcomes);
        const { effects: _inlinePrefix, ...rest } = authored;
        return { ...rest, outcomes: name };
    }) }));
    const usages = new Map<string, number>();
    function count(value: unknown): void {
        if (Array.isArray(value)) { for (const item of value) count(item); }
        if (!isObject(value)) return;
        if (isCondition(value)) {
            const key = JSON.stringify(value);
            usages.set(key, (usages.get(key) ?? 0) + 1);
        }
        for (const child of Object.values(value)) count(child);
    }
    count({ authored, endings, timeline, timeEvents, outcomeSets: Object.fromEntries(outcomeSets) });

    const definitions = new Map<string, unknown>();
    function reuse(value: unknown, inline = false): unknown {
        if (Array.isArray(value)) return value.map((entry) => reuse(entry));
        if (!isObject(value)) return value;
        if (!inline && isCondition(value)) {
            const key = JSON.stringify(value);
            if ((usages.get(key) ?? 0) >= (key.length >= 110 ? 2 : 4)) {
                const name = conditionName(value as ConditionV2, key);
                if (!definitions.has(name)) definitions.set(name, reuse(value, true));
                return name;
            }
        }
        return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, reuse(entry)]));
    }

    type AuthoredAction = (typeof authored)[number]['actions'][number];
    const shared = new Map<string, AuthoredAction>();
    const references = new Map<AuthoredAction, string>();
    const signatures = groupBy(authored.flatMap(({ actions }) => actions), ({ id: _id, text: _text, ...rest }) => JSON.stringify(rest));
    for (const [signature, actions] of signatures) {
        if (actions.length < 2) continue;
        const [first] = actions;
        const name = `${identifier(first.id)}_${shortHash(signature)}`;
        shared.set(name, first);
        for (const action of actions) references.set(action, name);
    }

    let filesWritten = 0;
    let lines = 0;
    let bytes = 0;
    async function write(name: string, data: unknown): Promise<string> {
        const yaml = stringify(data, { defaultStringType: 'QUOTE_DOUBLE', lineWidth: 0, doubleQuotedMinMultiLineLength: Infinity });
        const file = join(directory, name);
        await writeFile(file, yaml, { flag: 'wx' });
        filesWritten++;
        lines += yaml.split('\n').length - 1;
        bytes += (await stat(file)).size;
        return name;
    }
    await mkdir(join(directory, 'scenes'));
    await mkdir(join(directory, 'endings'));
    const sceneFiles: string[] = [];
    const endingFiles: string[] = [];
    for (const { id, actions, ...rest } of authored) {
        const uses = actions.map((action) => {
            const use = references.get(action);
            if (!use) return action;
            return { use, id: action.id, ...(action.text !== shared.get(use)?.text && { text: action.text }) };
        });
        sceneFiles.push(await write(`scenes/${id}.yaml`, reuse({ id, ...rest, actions: uses })));
    }
    for (const ending of endings) endingFiles.push(await write(`endings/${ending.id}.yaml`, reuse(ending)));
    const files = {
        state: await write('state.yaml', initialState), scenes: sceneFiles, endings: endingFiles,
        ...(timeline && { timeline: await write('timeline.yaml', reuse(timeline)) }),
        ...(timeEvents && { timeEvents: await write('time-events.yaml', reuse(timeEvents)) }),
        ...(shared.size && { sharedActions: await write('actions.yaml', reuse(Object.fromEntries(shared))) }),
        ...(outcomeSets.size && { outcomeSets: await write('outcome-sets.yaml', reuse(Object.fromEntries(outcomeSets))) }),
        ...(definitions.size && { conditions: await write('conditions.yaml', Object.fromEntries([...definitions].sort(([a], [b]) => a.localeCompare(b, 'en')))) }),
    };
    const manifest = await write('manifest.yaml', { format: 'scenario-v2', ...header, files });
    return { manifestPath: join(directory, manifest), files: filesWritten, lines, bytes,
        namedConditions: definitions.size, sharedActions: shared.size, sharedActionPlacements: references.size,
        outcomeSets: outcomeSets.size, outcomeSetPlacements: outcomePlacements.size };
}
