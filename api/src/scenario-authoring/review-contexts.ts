import { ok } from 'node:assert/strict';

import type { ScenarioState, StateValue } from '../plays/types/play-v2.js';
import type { ActionEvaluationContextV2, ConditionV2 } from '../plays/types/scenario-v2.js';

type Snapshot = 'start' | 'end';
type Axis = { values: Set<StateValue>; apply: (context: ActionEvaluationContextV2, value: StateValue) => void };

// A finite partition of literal comparisons. An unsupported operand or oversized domain fails the review test.
export function* reviewContexts(initial: ScenarioState, inputs: { conditions: ConditionV2[]; at: Snapshot }[]) {
    const axes = new Map<string, Axis>();
    function add(key: string, value: StateValue, apply: Axis['apply'], base?: StateValue) {
        let axis = axes.get(key);
        if (!axis) { axis = { values: new Set(base === undefined ? [] : [base]), apply }; axes.set(key, axis); }
        axis.values.add(value);
    }
    function collect(condition: ConditionV2, at: Snapshot): void {
        if (condition.op === 'AND' || condition.op === 'OR') { condition.conditions.forEach((child) => collect(child, at)); return; }
        if (condition.op === 'NOT') { collect(condition.condition, at); return; }
        if (!('left' in condition) && !('path' in condition)) throw new Error('Unsupported review condition');
        const value = condition.value;
        if (typeof value === 'object') throw new Error('Reference comparisons require their own review domain');
        const reference = 'left' in condition ? condition.left : undefined;
        const moment = reference ? (reference.at === 'ACTION_START' ? 'start' : 'end') : at;
        const stateKey = moment === 'start' ? 'startState' : 'endState';
        if (reference?.kind === 'TIME') {
            const timeKey = moment === 'start' ? 'startMinute' : 'endMinute';
            add(timeKey, value, (context, sample) => { context[timeKey] = Number(sample); });
            return;
        }
        const path = 'path' in condition ? condition.path : reference?.path;
        if (condition.op === 'INCLUDES' && path === 'knowledge.knownFacts' && typeof value === 'string') {
            add(`${moment}:${path}:${value}`, true, (context, sample) => {
                const facts = context[stateKey].knowledge.knownFacts.filter((fact) => fact !== value);
                context[stateKey].knowledge.knownFacts = sample ? [...facts, value] : facts;
            });
            return;
        }
        const [section, field] = path?.split('.') ?? [];
        if ((section !== 'world' && section !== 'player') || !field) throw new Error(`Unsupported review state path ${path}`);
        add(`${moment}:${path}`, value, (context, sample) => { context[stateKey][section][field] = sample; }, initial[section][field]);
    }
    for (const { conditions, at } of inputs) for (const condition of conditions) collect(condition, at);
    const variables = [...axes.values()];
    const domains = variables.map(({ values }): StateValue[] => {
        const literals = [...values];
        if (literals.every((entry) => typeof entry === 'boolean')) return [false, true];
        if (literals.every((entry) => typeof entry === 'number')) {
            const ordered = [...literals].sort((a, b) => a - b);
            const samples = new Set(ordered.flatMap((entry) => [entry - 0.25, entry, entry + 0.25]));
            for (let index = 1; index < ordered.length; index++) {
                const low = ordered[index - 1]; const high = ordered[index];
                if (![...samples].some((sample) => sample > low && sample < high)) samples.add((low + high) / 2);
            }
            return [...samples];
        }
        ok(literals.every((entry) => typeof entry === 'string' && entry !== '__other__'), 'Invalid literal review domain');
        return [...literals, '__other__'];
    });
    const total = domains.reduce((count, domain) => count * domain.length, 1);
    ok(total <= 200_000, `Review needs ${total} combinations; increase coverage explicitly`);
    const copyState = () => ({ player: { ...initial.player }, world: { ...initial.world },
        knowledge: { knownFacts: [...initial.knowledge.knownFacts] } });
    for (let index = 0; index < total; index++) {
        const context = { startState: copyState(), endState: copyState(), startMinute: 0, endMinute: 0 };
        let remaining = index;
        for (const [position, { apply }] of variables.entries()) {
            const domain = domains[position];
            apply(context, domain[remaining % domain.length]);
            remaining = Math.floor(remaining / domain.length);
        }
        if (!axes.has('startMinute')) context.startMinute = Number(context.startState.player.minute);
        if (!axes.has('endMinute')) context.endMinute = context.startMinute;
        yield context;
    }
}
