import type { ScenarioState } from '../plays/types/play-v2.js';
import type { ConditionV2, OutcomeEffectV2, ScenarioV2 } from '../plays/types/scenario-v2.js';
import { locationFor, type AuthoringDiagnostic, type SourceLocation } from './source.js';

type Moment = 'VIEW' | 'ACTION_START' | 'ACTION_END';
type Result = boolean | undefined;
type Probe = (input: ReadonlyMap<string, boolean>) => Result;
type Group = { conditions: ConditionV2[]; moment: Moment };

const axisLimit = 10;
const unknown = () => undefined;

function combine(parts: Probe[], conjunction: boolean): Probe {
    return (input) => {
        let unresolved = false;
        for (const part of parts) {
            const result = part(input);
            if (result === !conjunction) return result;
            if (result === undefined) unresolved = true;
        }
        return unresolved ? undefined : conjunction;
    };
}

function model(initial: ScenarioState, groups: Group[]) {
    const axes = new Set<string>();
    function state(path: string, moment: Moment): Probe {
        const [section, key] = path.split('.');
        if ((section !== 'player' && section !== 'world') || typeof initial[section][key] !== 'boolean') return unknown;
        const axis = `${moment}:${path}`;
        axes.add(axis);
        return (input) => input.get(axis);
    }

    function condition(value: ConditionV2, moment: Moment): Probe {
        if (value.op === 'AND' || value.op === 'OR') {
            return combine(value.conditions.map((child) => condition(child, moment)), value.op === 'AND');
        }
        if (value.op === 'NOT') {
            const child = condition(value.condition, moment);
            return (input) => {
                const result = child(input);
                return result === undefined ? undefined : !result;
            };
        }
        if (value.op !== 'EQ' && value.op !== 'NEQ') return unknown;
        if ('path' in value) {
            const literal = value.value;
            return typeof literal === 'boolean' ? compare(state(value.path, moment), () => literal, value.op) : unknown;
        }
        if (value.left.kind !== 'STATE') return unknown;
        const literal = value.value;
        const right = typeof literal === 'boolean' ? () => literal :
            typeof literal === 'object' && literal.kind === 'STATE' ? state(literal.path, literal.at) : unknown;
        return compare(state(value.left.path, value.left.at), right, value.op);
    }

    function compare(left: Probe, right: Probe, op: 'EQ' | 'NEQ'): Probe {
        return (input) => {
            const a = left(input);
            const b = right(input);
            if (a === undefined || b === undefined) return undefined;
            return op === 'EQ' ? a === b : a !== b;
        };
    }

    const probes = groups.map(({ conditions, moment }) => combine(conditions.map((entry) => condition(entry, moment)), true));
    return { probes, axes: [...axes].sort() };
}

function* inputs(axes: string[]) {
    for (let index = 0; index < 2 ** axes.length; index++) {
        yield new Map(axes.map((axis, bit) => [axis, (index & (1 << bit)) !== 0]));
    }
}

function witness(input: ReadonlyMap<string, boolean>): string {
    return [...input].map(([key, value]) => `${key}=${value}`).join(', ') || '항상 참인 조건';
}

const group = (conditions: ConditionV2[], moment: Moment): Group => ({ conditions, moment });

export function analyzeScenario(scenario: ScenarioV2, locations: ReadonlyMap<string, SourceLocation>): AuthoringDiagnostic[] {
    const diagnostics: AuthoringDiagnostic[] = [];
    function report(code: string, path: string, message: string, related?: string, analysis?: AuthoringDiagnostic['analysis']): void {
        diagnostics.push({ code, message, status: code === 'PATH_CHECK_REQUIRED' ? 'unverified' : 'potential',
            location: locationFor(locations, path),
            ...(analysis && { analysis, context: { fieldPath: path } }),
            ...(related && { related: locationFor(locations, related) }) });
    }

    function selection(path: string, eligible: Group, choices: Group[], mode: 'fragment' | 'duration') {
        const { probes: [eligibility, ...options], axes } = model(scenario.initialState, [eligible, ...choices]);
        let unresolved = axes.length > axisLimit;
        let gap = false;
        let overlap = false;
        if (!unresolved) {
            for (const input of inputs(axes)) {
                const available = eligibility(input);
                if (available === false) continue;
                const decisions = options.map((probe) => probe(input));
                const matches = decisions.filter((value) => value === true).length;
                const possible = decisions.filter((value) => value !== false).length;
                if (available === true && possible === 0 && !gap) {
                    report(mode === 'fragment' ? 'FRAGMENT_GAP' : 'DURATION_GAP', path, `일치하는 ${mode === 'fragment' ? '텍스트 문단' : '목표 규칙'}이 없는 입력이 있습니다. ${witness(input)}`);
                    gap = true;
                }
                if (mode === 'duration' && available === true && matches > 1 && !overlap) {
                    report('DURATION_OVERLAP', path, `여러 목표가 일치하는 입력이 있습니다. ${witness(input)}`);
                    overlap = true;
                }
                if ((matches === 0 && (possible > 0 || available === undefined)) ||
                    (mode === 'duration' && possible > 1 && (matches <= 1 || available === undefined))) unresolved = true;
            }
        }
        if (unresolved) report('PATH_CHECK_REQUIRED', path, '불리언 모델로 결정할 수 없는 규칙은 실제 도달 경로에서 확인해야 합니다.', undefined,
            { check: mode, limitation: axes.length > axisLimit ? 'axis-limit' : 'unsupported-comparison' });
    }

    function effectConflicts(path: string, effects: OutcomeEffectV2[], eligible: Group[]) {
        const writes = new Map<string, number[]>();
        for (const [index, effect] of effects.entries()) {
            const key = effect.type === 'APPEND_UNIQUE' || effect.type === 'REMOVE' ? `${effect.path}:${effect.value}` : effect.path;
            const earlier = writes.get(key) ?? [];
            for (const previous of earlier) {
                const guards = [group(effects[previous].when ?? [], 'ACTION_END'), group(effect.when ?? [], 'ACTION_END')];
                const { probes, axes } = model(scenario.initialState, [...eligible, ...guards]);
                const both = combine(probes, true);
                let unresolved = axes.length > axisLimit;
                let example: ReadonlyMap<string, boolean> | undefined;
                if (!unresolved) {
                    for (const input of inputs(axes)) {
                        const result = both(input);
                        if (result === true) { example = input; break; }
                        if (result === undefined) unresolved = true;
                    }
                }
                if (example) {
                    report('EFFECT_WRITE', `${path}[${index}]`, `${effect.path}에 두 효과가 쓰는 입력이 있습니다. 선언 순서로 적용합니다. ${witness(example)}`, `${path}[${previous}]`);
                } else if (unresolved) {
                    const relatedFieldPath = `${path}[${previous}]`;
                    report('PATH_CHECK_REQUIRED', `${path}[${index}]`, `${effect.path}의 동시 쓰기 여부는 실제 경로에서 확인해야 합니다.`, relatedFieldPath,
                        { check: 'effect', limitation: axes.length > axisLimit ? 'axis-limit' : 'unsupported-comparison', relatedFieldPath });
                }
            }
            writes.set(key, [...earlier, index]);
        }
    }

    for (const [sceneIndex, scene] of scenario.scenes.entries()) {
        const path = `scenes[${sceneIndex}]`;
        if (scene.fragments) selection(`${path}.fragments`, group([], 'VIEW'),
            scene.fragments.filter((fragment) => fragment.text !== undefined).map(({ when }) => group(when, 'VIEW')), 'fragment');
        for (const [index, action] of scene.actions.entries()) {
            const actionPath = `${path}.actions[${index}]`;
            const when = group(action.when, 'ACTION_START');
            if (action.duration) selection(`${actionPath}.duration.targets`, when,
                action.duration.targets.map((target) => group(target.when, 'ACTION_START')), 'duration');
            for (const [resultIndex, outcome] of action.outcomes.entries()) {
                effectConflicts(`${actionPath}.outcomes[${resultIndex}].effects`, outcome.effects, [when, group(outcome.when, 'ACTION_END')]);
            }
        }
    }
    for (const [index, event] of (scenario.timeEvents ?? []).entries()) {
        effectConflicts(`timeEvents[${index}].effects`, event.effects, [group(event.when, 'ACTION_END')]);
    }
    for (const [index, event] of (scenario.timeline ?? []).entries()) {
        const when = event.after === undefined ? event.when : [];
        effectConflicts(`timeline[${index}].effects`, event.effects, [group(when, 'ACTION_END')]);
    }
    return diagnostics;
}
