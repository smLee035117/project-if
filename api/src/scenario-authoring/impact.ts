import type { ScenarioV2 } from '../plays/types/scenario-v2.js';
import { fail, type SourceLocation, type SourceNode, type SourceReference } from './source.js';

export type ReferenceTarget = Pick<SourceReference, 'kind' | 'name'>;
type Definition = ReferenceTarget & { node: SourceNode; location: SourceLocation };

type Placement = {
    location: SourceLocation;
    fieldPath: string;
    sceneId?: string;
    actionId?: string;
    endingId?: string;
    eventId?: string;
    useCount: number;
    minDepth: number;
    maxDepth: number;
    trace: SourceReference[];
};

export type ReferenceImpact = {
    target: ReferenceTarget & { location: SourceLocation };
    definitions: (ReferenceTarget & { location: SourceLocation; depth: number; useCount: number })[];
    placements: Placement[];
    counts: { definitions: number; placements: number; directPlacementUses: number; indirectPlacementUses: number; files: number; maxDepth: number };
};

const keyOf = ({ kind, name }: ReferenceTarget) => `${kind}:${name}`;
const at = ({ file, line, col }: SourceLocation) => JSON.stringify([file, line, col]);

function directReferences(node: SourceNode, found = new Map<string, SourceReference>()) {
    const ref = node.references?.[0];
    if (ref) {
        found.set(`${keyOf(ref)}:${at(ref.use)}`, ref);
        return found;
    }
    const children = node.value instanceof Map ? node.value.values() : Array.isArray(node.value) ? node.value : [];
    for (const child of children) directReferences(child, found);
    return found;
}

function placementScope(scenario: ScenarioV2, fieldPath: string) {
    const [, section, index, action] = /^(scenes|endings|timeline|timeEvents)\[(\d+)\](?:\.actions\[(\d+)\])?/.exec(fieldPath) ?? [];
    switch (section) {
        case 'scenes': {
            const scene = scenario.scenes[Number(index)];
            return { sceneId: scene.id, ...(action !== undefined && { actionId: scene.actions[Number(action)].id }) };
        }
        case 'endings': return { endingId: scenario.endings[Number(index)].id };
        case 'timeline': return { eventId: scenario.timeline?.[Number(index)].eventId };
        case 'timeEvents': return { eventId: scenario.timeEvents?.[Number(index)].id };
        default: return {};
    }
}

export function referenceImpact(
    target: ReferenceTarget, definitions: Definition[], scenario: ScenarioV2,
    usages: ReadonlyMap<string, readonly SourceReference[]>, manifest: SourceNode,
): ReferenceImpact {
    const key = keyOf(target);
    const origin = definitions.find((definition) => keyOf(definition) === key)
        ?? fail(manifest, 'REFERENCE_TARGET', `정의되지 않은 참조 대상 ${key}`);
    const callers = new Map<string, Definition[]>();
    const direct = new Map<string, SourceReference[]>();
    for (const definition of definitions) {
        const refs = [...directReferences(definition.node).values()];
        direct.set(keyOf(definition), refs);
        for (const used of new Set(refs.map(keyOf))) {
            const previous = callers.get(used);
            if (previous) previous.push(definition);
            else callers.set(used, [definition]);
        }
    }
    const reached = new Map([[key, 0]]);
    const pending = [origin];
    for (const current of pending) {
        const from = keyOf(current);
        for (const definition of callers.get(from) ?? []) {
            const id = keyOf(definition);
            if (reached.has(id)) continue;
            reached.set(id, reached.get(from)! + 1);
            pending.push(definition);
        }
    }
    const affected = pending.slice(1).map(({ kind, name, location }) => {
        const id = keyOf({ kind, name });
        return { kind, name, location, depth: reached.get(id)!,
            useCount: direct.get(id)!.filter((reference) => reached.has(keyOf(reference))).length };
    });

    const seenChains = new Set<readonly SourceReference[]>();
    const seenUses = new Set<string>();
    const placements = new Map<string, Placement>();
    let directPlacementUses = 0;
    for (const [fieldPath, refs] of usages) {
        if (seenChains.has(refs)) continue;
        seenChains.add(refs);
        const index = refs.findIndex((ref) => keyOf(ref) === key);
        if (index === -1) continue;
        const trace = refs.slice(0, index + 1);
        const depth = trace.length;
        const scope = placementScope(scenario, fieldPath);
        const placement = JSON.stringify([scope, at(trace[0].use)]);
        const occurrence = JSON.stringify([placement, trace.map((ref) => [keyOf(ref), at(ref.use)])]);
        if (seenUses.has(occurrence)) continue;
        seenUses.add(occurrence);
        if (depth === 1) directPlacementUses++;
        const entry = placements.get(placement);
        if (entry) {
            entry.useCount++;
            entry.minDepth = Math.min(entry.minDepth, depth);
            if (entry.maxDepth < depth) { entry.maxDepth = depth; entry.trace = trace; }
        } else {
            placements.set(placement, { ...scope, location: trace[0].use, fieldPath, useCount: 1, minDepth: depth, maxDepth: depth, trace });
        }
    }
    const used = [...placements.values()];
    return { target: { ...target, location: origin.location }, definitions: affected, placements: used,
        counts: { definitions: affected.length, placements: used.length, directPlacementUses,
            indirectPlacementUses: seenUses.size - directPlacementUses,
            files: new Set(used.map(({ location }) => location.file)).size,
            maxDepth: used.reduce((max, { maxDepth }) => Math.max(max, maxDepth), 0) } };
}
