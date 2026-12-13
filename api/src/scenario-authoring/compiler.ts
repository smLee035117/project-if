import { realpath } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep, win32 } from 'node:path';

import { ScenarioValidationError, validateScenarioV2 } from '../plays/scenario-validator-v2.js';
import type { ScenarioV2 } from '../plays/types/scenario-v2.js';
import { analyzeScenario } from './static-checks.js';
import { referenceImpact, type ReferenceImpact, type ReferenceTarget } from './impact.js';
import {
    AuthoringError, emit, fail, fields, items, locationFor, nearestPath, readSource, required, string,
    type AuthoringDiagnostic, type SourceLocation, type SourceNode, type SourceReference,
} from './source.js';

export type CompiledScenario = {
    scenario: ScenarioV2;
    json: string;
    locations: ReadonlyMap<string, SourceLocation>;
    diagnostics: AuthoringDiagnostic[];
    impact?: ReferenceImpact;
};

function useDefinition(node: SourceNode, usage: SourceNode, reference: Omit<SourceReference, 'use'>): SourceNode {
    return { ...node, references: [{ ...reference, use: usage.location }, ...(node.references ?? [])] };
}

class Definitions {
    private readonly conditions = new Map<string, SourceNode>();
    private readonly actions = new Map<string, SourceNode>();
    private readonly results = new Map<string, SourceNode>();

    constructor(
        private readonly predicates: ReadonlyMap<string, SourceNode>,
        private readonly shared: ReadonlyMap<string, SourceNode>,
        private readonly outcomeSets: ReadonlyMap<string, SourceNode>,
    ) {
        for (const [name, node] of predicates) this.resolveCondition(name, node, []);
        for (const [name, node] of outcomeSets) this.resolveOutcomeSet(name, node, []);
        for (const [name, node] of shared) this.actions.set(name, this.action(node, name));
    }

    definitions() {
        return [
            ...[...this.conditions].map(([name, node]) => ({ kind: 'condition' as const, name, node, location: this.predicates.get(name)!.location })),
            ...[...this.actions].map(([name, node]) => ({ kind: 'action' as const, name, node, location: this.shared.get(name)!.location })),
            ...[...this.results].map(([name, node]) => ({ kind: 'outcomes' as const, name, node, location: this.outcomeSets.get(name)!.location })),
        ];
    }

    private resolveCondition(name: string, node: SourceNode, chain: string[]): SourceNode {
        const resolved = this.conditions.get(name);
        if (resolved) return resolved;
        const definition = this.predicates.get(name) ?? fail(node, 'CONDITION_REFERENCE', `정의되지 않은 조건 ${name}`);
        if (chain.includes(name)) fail(node, 'CONDITION_CYCLE', `순환 조건 ${[...chain, name].join(' → ')}`);
        const compiled = this.condition(definition, [...chain, name]);
        this.conditions.set(name, compiled);
        return compiled;
    }

    private condition(node: SourceNode, chain: string[] = []): SourceNode {
        if (typeof node.value === 'string') {
            const name = node.value;
            const resolved = this.resolveCondition(name, node, chain);
            return useDefinition(resolved, node, { kind: 'condition', name, definition: this.predicates.get(name)!.location });
        }
        const value = fields(node, ['op', 'path', 'left', 'value', 'conditions', 'condition']);
        const op = required(value, 'op', node).value;
        if (op === 'AND' || op === 'OR') {
            fields(node, ['op', 'conditions']);
            const children = required(value, 'conditions', node);
            return { ...node, value: new Map([['op', value.get('op')!], ['conditions', {
                ...children, value: items(children).map((child) => this.condition(child, chain)),
            }]]) };
        }
        if (op === 'NOT') {
            fields(node, ['op', 'condition']);
            return { ...node, value: new Map([['op', value.get('op')!], ['condition', this.condition(required(value, 'condition', node), chain)]]) };
        }
        if (value.has('conditions') || value.has('condition')) fail(node, 'CONDITION_SHAPE', '비교 조건에는 중첩 조건 필드를 사용할 수 없습니다.');
        for (const key of ['left', 'value']) {
            const operand = value.get(key);
            if (operand?.value instanceof Map) fields(operand, ['kind', 'at', 'path']);
        }
        return { ...node, value };
    }

    private conditionsAt(value: Map<string, SourceNode>, key: string, parent: SourceNode): void {
        const list = value.get(key) ?? { ...parent, value: [] };
        value.set(key, { ...list, value: items(list).map((node) => this.condition(node)) });
    }

    private effects(node: SourceNode): SourceNode[] {
        return items(node).map((item) => {
            const value = fields(item, ['type', 'path', 'value', 'from', 'when']);
            if (value.has('when')) this.conditionsAt(value, 'when', item);
            const from = value.get('from');
            if (from) fields(from, ['kind', 'at', 'path']);
            return { ...item, value };
        });
    }

    private duration(value: Map<string, SourceNode>, node: SourceNode): void {
        const duration = required(value, 'duration', node);
        value.delete('duration');
        if (typeof duration.value === 'number') {
            value.set('durationMinutes', duration);
            return;
        }
        const until = required(fields(duration, ['until']), 'until', duration);
        const targets = items(until).map((target) => {
            const targetFields = fields(target, ['minute', 'when']);
            const minute = required(targetFields, 'minute', target);
            if (minute.value instanceof Map) fields(minute, ['kind', 'at', 'path']);
            this.conditionsAt(targetFields, 'when', target);
            return { ...target, value: targetFields };
        });
        value.set('duration', { ...duration, value: new Map([
            ['kind', { ...duration, value: 'UNTIL' }], ['targets', { ...until, value: targets }],
        ]) });
    }

    private outcome(node: SourceNode, commonEffects: SourceNode[]): SourceNode {
        const value = fields(node, ['text', 'when', 'effects', 'goto', 'end', 'narrateEvents']);
        const local = value.get('effects') ?? { ...node, value: [] };
        value.set('effects', { ...local, value: [...commonEffects, ...this.effects(local)] });
        this.conditionsAt(value, 'when', node);
        const goto = value.get('goto');
        const end = value.get('end');
        if (goto && end) fail(end, 'TRANSITION', 'goto와 end는 함께 사용할 수 없습니다.');
        const origin = goto ?? end ?? node;
        const transition = new Map<string, SourceNode>([['type', { ...origin, value: goto ? 'GOTO' : end ? 'END' : 'STAY' }]]);
        if (goto) transition.set('sceneId', goto);
        if (end) transition.set('endingId', end);
        value.set('transition', { ...origin, value: transition });
        value.set('resultText', value.get('text') ?? { ...node, value: '' });
        for (const key of ['goto', 'end', 'text']) value.delete(key);
        return { ...node, value };
    }

    private resolveOutcomeSet(name: string, usage: SourceNode, chain: string[]): SourceNode {
        const compiled = this.results.get(name);
        if (compiled) return compiled;
        const definition = this.outcomeSets.get(name) ?? fail(usage, 'OUTCOME_REFERENCE', `정의되지 않은 공통 결과 ${name}`);
        if (chain.includes(name)) fail(usage, 'OUTCOME_CYCLE', `순환 공통 결과 ${[...chain, name].join(' → ')}`);
        const result = { ...definition, value: this.outcomeEntries(definition, undefined, [], [...chain, name]) };
        this.results.set(name, result);
        return result;
    }

    private outcomeSetUse(usage: SourceNode, actionEffects: SourceNode | undefined, chain: string[]): SourceNode {
        if (actionEffects) fail(actionEffects, 'OUTCOME_REFERENCE', '공통 결과 목록은 행동 수준의 효과와 함께 사용할 수 없습니다.');
        const name = string(usage);
        const definition = this.resolveOutcomeSet(name, usage, chain);
        if (items(definition).length === 0) fail(usage, 'OUTCOME_REFERENCE', `비어 있는 공통 결과 ${name}를 사용할 수 없습니다.`);
        return useDefinition(definition, usage, { kind: 'outcomes', name, definition: definition.location });
    }

    private outcomeEntries(node: SourceNode, actionEffects: SourceNode | undefined, commonEffects: SourceNode[], chain: string[]) {
        return items(node).flatMap((entry) => {
            const ref = entry.value instanceof Map ? entry.value.get('use') : undefined;
            if (!ref) return [this.outcome(entry, commonEffects)];
            fields(entry, ['use']);
            const block = this.outcomeSetUse(ref, actionEffects, chain);
            return items(block).map((outcome) => ({ ...outcome, references: [...block.references!, ...(outcome.references ?? [])] }));
        });
    }

    private action(node: SourceNode, templateName?: string): SourceNode {
        const value = fields(node, ['id', 'text', 'when', 'duration', 'effects', 'outcomes']);
        if (!value.has('id') && templateName !== undefined) value.set('id', { ...node, value: templateName });
        this.conditionsAt(value, 'when', node);
        this.duration(value, node);
        const actionEffects = value.get('effects');
        const commonEffects = this.effects(actionEffects ?? { ...node, value: [] });
        value.delete('effects');
        const outcomes = required(value, 'outcomes', node);
        value.set('outcomes', typeof outcomes.value === 'string' ? this.outcomeSetUse(outcomes, actionEffects, []) :
            { ...outcomes, value: this.outcomeEntries(outcomes, actionEffects, commonEffects, []) });
        return { ...node, value };
    }

    private actionAt(node: SourceNode): SourceNode {
        const original = fields(node);
        const reference = original.get('use');
        if (!reference) return this.action(node);
        const local = fields(node, ['use', 'id', 'text', 'when', 'replaceWhen']);
        const name = string(reference);
        const definition = this.actions.get(name) ?? fail(reference, 'ACTION_REFERENCE', `정의되지 않은 공통 행동 ${name}`);
        const value = fields(definition);
        for (const key of ['id', 'text']) {
            const override = local.get(key);
            if (override) value.set(key, { ...override, localOverride: true });
        }
        const extra = local.get('when');
        const replacement = local.get('replaceWhen');
        if (extra && replacement) fail(replacement, 'ACTION_WHEN', 'when과 replaceWhen을 함께 사용할 수 없습니다.');
        const localGuard = replacement ?? extra;
        if (localGuard) {
            const inherited = value.get('when')!;
            const conditions = items(localGuard).map((condition) => ({ ...this.condition(condition), localOverride: true as const }));
            value.set('when', replacement ? { ...localGuard, value: conditions, localOverride: true } :
                { ...inherited, value: [...items(inherited), ...conditions] });
        }
        return useDefinition({ ...definition, value }, reference, { kind: 'action', name, definition: definition.location });
    }

    private narration(node: SourceNode, allowed: string[], requireWhen = false): SourceNode {
        const value = fields(node, allowed);
        if (requireWhen) required(value, 'when', node);
        this.conditionsAt(value, 'when', node);
        return { ...node, value };
    }

    private narratives(value: Map<string, SourceNode>): void {
        for (const key of ['narratives', 'fragments']) {
            const list = value.get(key);
            if (!list) continue;
            const allowed = key === 'fragments' ? ['when', 'text', 'extraParagraphBreak'] : ['when', 'text'];
            value.set(key, { ...list, value: items(list).map((entry) => this.narration(entry, allowed)) });
        }
    }

    scene(node: SourceNode): SourceNode {
        const value = fields(node, ['id', 'location', 'description', 'narratives', 'fragments', 'actions']);
        this.narratives(value);
        const actions = value.get('actions') ?? { ...node, value: [] };
        value.set('actions', { ...actions, value: items(actions).map((action) => this.actionAt(action)) });
        return { ...node, value };
    }

    ending(node: SourceNode): SourceNode {
        const value = fields(node, ['id', 'state', 'title', 'description', 'requirements', 'narratives', 'fragments']);
        this.narratives(value);
        this.conditionsAt(value, 'requirements', node);
        return { ...node, value };
    }

    event(node: SourceNode, timeline: boolean): SourceNode {
        const value = fields(node, timeline
            ? ['eventId', 'description', 'atMinute', 'after', 'when', 'effects', 'narration']
            : ['id', 'atMinute', 'when', 'effects', 'narration']);
        const after = value.get('after');
        if (after) {
            const schedule = fields(after, ['trigger', 'delayMinutes', 'when']);
            if (!schedule.has('trigger')) schedule.set('trigger', { ...after, value: 'WHEN_BECOMES_TRUE' });
            this.conditionsAt(schedule, 'when', after);
            value.set('after', { ...after, value: schedule });
        } else {
            this.conditionsAt(value, 'when', node);
        }
        const effects = required(value, 'effects', node);
        value.set('effects', { ...effects, value: this.effects(effects) });
        const narration = value.get('narration');
        if (narration) value.set('narration', this.narration(narration, ['text', 'when'], true));
        return { ...node, value };
    }

    unused(usages: Iterable<readonly SourceReference[]>): AuthoringDiagnostic[] {
        const used = { condition: new Set<string>(), action: new Set<string>(), outcomes: new Set<string>() };
        for (const references of new Set(usages)) {
            for (const { kind, name } of references) used[kind].add(name);
        }
        const diagnostics: AuthoringDiagnostic[] = [];
        for (const [kind, definitions, label] of [['condition', this.predicates, '조건'], ['action', this.shared, '공통 행동'],
            ['outcomes', this.outcomeSets, '공통 결과']] as const) {
            for (const [name, definition] of definitions) {
                if (!used[kind].has(name)) diagnostics.push({ code: 'UNUSED_DEFINITION', status: 'notice',
                    message: `사용되지 않는 ${label} ${name}`, location: definition.location });
            }
        }
        return diagnostics;
    }
}

function validatorDiagnostic(
    error: unknown,
    data: unknown,
    locations: ReadonlyMap<string, SourceLocation>,
    usages: ReadonlyMap<string, readonly SourceReference[]>,
): AuthoringDiagnostic {
    const message = error instanceof Error ? error.message : String(error);
    const fieldPath = error instanceof ScenarioValidationError ? error.scenarioPath :
        /^[a-zA-Z]+(?:\[\d+\]|\.[a-zA-Z]+)*/.exec(message)?.[0] ?? '';
    const origin = nearestPath(locations, fieldPath);
    const references = usages.get(origin);
    const [, sceneIndex, actionIndex] = /^scenes\[(\d+)\](?:\.actions\[(\d+)\])?/.exec(fieldPath) ?? [];
    const scene = sceneIndex === undefined ? undefined : (data as Partial<ScenarioV2>).scenes?.[Number(sceneIndex)];
    const action = actionIndex === undefined ? undefined : scene?.actions?.[Number(actionIndex)];
    return {
        code: 'SCENARIO_V2', message,
        location: references?.[0].use ?? locationFor(locations, fieldPath),
        ...(references && { related: locationFor(locations, fieldPath) }),
        context: { fieldPath, sceneId: scene?.id, actionId: action?.id, references },
    };
}

export async function compileScenario(manifestPath: string, options: { impact?: ReferenceTarget } = {}): Promise<CompiledScenario> {
    const manifest = await readSource(resolve(manifestPath));
    const root = dirname(await realpath(resolve(manifestPath)));
    const format = required(fields(manifest), 'format', manifest);
    const lossless = format.value === 'scenario-v2-lossless';
    if (format.value !== 'scenario-v2' && !lossless) fail(format, 'SOURCE_FORMAT', 'format은 scenario-v2 또는 scenario-v2-lossless여야 합니다.');
    const header = fields(manifest, lossless ? ['format', 'runtime', 'files'] : ['format', 'scenarioId', 'version', 'title', 'initialSceneId', 'files', 'autoTrack']);
    const includes = required(header, 'files', manifest);
    const fileFields = fields(includes, ['state', 'scenes', 'endings', 'timeline', 'timeEvents', ...(lossless ? [] : ['conditions', 'sharedActions', 'outcomeSets'])]);

    async function include(reference: SourceNode): Promise<SourceNode> {
        const name = string(reference);
        const abs = resolve(root, name);
        function insideRoot(file: string): boolean {
            const fromRoot = relative(root, file);
            return fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot);
        }
        if (isAbsolute(name) || win32.isAbsolute(name) || !insideRoot(abs) || !['.yaml', '.yml'].includes(extname(name))) {
            fail(reference, 'SOURCE_FILE', '원본 디렉터리 안의 상대 YAML 경로가 필요합니다.');
        }
        const physical = await realpath(abs).catch(() => fail(reference, 'SOURCE_FILE', `파일을 열 수 없습니다. ${name}`));
        if (!insideRoot(physical)) fail(reference, 'SOURCE_FILE', '원본 디렉터리 밖을 가리키는 파일은 읽을 수 없습니다.');
        return readSource(physical, reference);
    }

    async function definitions(name: string): Promise<Map<string, SourceNode>> {
        const reference = fileFields.get(name);
        return reference ? fields(await include(reference)) : new Map();
    }

    const symbols = lossless ? undefined : new Definitions(await definitions('conditions'), await definitions('sharedActions'), await definitions('outcomeSets'));
    const output = lossless ? fields(required(header, 'runtime', manifest)) : new Map<string, SourceNode>([['schemaVersion', { ...format, value: 2 }]]);
    if (lossless) {
        for (const key of ['initialState', 'scenes', 'endings', 'timeline', 'timeEvents']) {
            const duplicate = output.get(key);
            if (duplicate) fail(duplicate, 'SOURCE_FIELD', `${key}는 runtime 대신 files에서 지정해야 합니다.`);
        }
    } else {
        for (const key of ['scenarioId', 'version', 'title', 'initialSceneId']) output.set(key, required(header, key, manifest));
        const track = header.get('autoTrack');
        if (track) {
            fields(track, ['endMinutePath', 'fromScenePath']);
            output.set('autoTrack', track);
        }
    }
    const initial = await include(required(fileFields, 'state', includes));
    if (!lossless) fields(initial, ['player', 'world', 'knowledge']);
    output.set('initialState', initial);
    for (const key of ['scenes', 'endings']) {
        const list = required(fileFields, key, includes);
        const compiled: SourceNode[] = [];
        for (const reference of items(list)) {
            const entry = await include(reference);
            compiled.push(symbols ? (key === 'scenes' ? symbols.scene(entry) : symbols.ending(entry)) : entry);
        }
        output.set(key, { ...list, value: compiled });
    }
    for (const key of ['timeline', 'timeEvents']) {
        const reference = fileFields.get(key);
        if (!reference) continue;
        const list = await include(reference);
        output.set(key, symbols ? { ...list, value: items(list).map((event) => symbols.event(event, key === 'timeline')) } : list);
    }

    const locations = new Map<string, SourceLocation>();
    const usages = new Map<string, readonly SourceReference[]>();
    const scenario: unknown = emit({ ...manifest, value: output }, locations, usages);
    try {
        validateScenarioV2(scenario);
    } catch (error) {
        throw new AuthoringError(validatorDiagnostic(error, scenario, locations, usages));
    }
    return { scenario, json: `${stringifyScenarioJson(scenario)}\n`, locations,
        diagnostics: [...analyzeScenario(scenario, locations), ...(symbols?.unused(usages.values()) ?? [])],
        ...(options.impact && { impact: referenceImpact(options.impact, symbols?.definitions() ?? [], scenario, usages, manifest) }) };
}

export function stringifyScenarioJson(scenario: ScenarioV2): string {
    // JSON.stringify normally writes negative zero as 0. Keep the parsed number value across imports.
    const json = JSON as typeof JSON & { rawJSON(text: string): unknown };
    return JSON.stringify(scenario, (_key, value) => Object.is(value, -0) ? json.rawJSON('-0') : value, 2);
}
