import type { ConditionV2 } from '../plays/types/scenario-v2.js';

type Literal = { operand: string; op: string; value: unknown; positive: boolean };
type Clause = Literal[];
const clauseLimit = 128;

function contradicts(a: Literal, b: Literal): boolean {
    if (a.operand !== b.operand) return false;
    if (a.op === b.op && a.value === b.value) return a.positive !== b.positive;
    return a.op === 'EQ' && b.op === 'EQ' && a.positive && b.positive;
}

function cross(left: Clause[], right: Clause[]): Clause[] | undefined {
    const alternatives: Clause[] = [];
    for (const a of left) {
        for (const b of right) {
            if (!a.some((first) => b.some((second) => contradicts(first, second)))) alternatives.push([...a, ...b]);
            if (alternatives.length > clauseLimit) return undefined;
        }
    }
    return alternatives;
}

function clauses(condition: ConditionV2, positive = true): Clause[] | undefined {
    if (condition.op === 'NOT') return clauses(condition.condition, !positive);
    if (condition.op === 'AND' || condition.op === 'OR') {
        const all = (condition.op === 'AND') === positive;
        let result: Clause[] = all ? [[]] : [];
        for (const child of condition.conditions) {
            const next = clauses(child, positive);
            if (!next) return undefined;
            const combined = all ? cross(result, next) : result.concat(next);
            if (!combined || combined.length > clauseLimit) return undefined;
            result = combined;
        }
        return result;
    }
    if (!('path' in condition) && !('left' in condition)) return undefined;
    const operand = 'path' in condition ? condition.path : JSON.stringify(condition.left);
    // Comparisons between references are treated as opaque propositions.
    if (typeof condition.value === 'object') return [[{ operand: JSON.stringify(condition), op: '', value: 0, positive }]];
    const normalized = { NEQ: 'EQ', LT: 'GTE', LTE: 'GT' } as const;
    const op = condition.op in normalized ? normalized[condition.op as keyof typeof normalized] : condition.op;
    return [[{ operand, op, value: condition.value, positive: op === condition.op ? positive : !positive }]];
}

export const all = (conditions: ConditionV2[]): ConditionV2 => conditions.length === 1 ? conditions[0] : { op: 'AND', conditions };

type Term = Map<string, ConditionV2>;

function term(guard: ConditionV2[]): Term {
    const atoms = guard.flatMap(function flatten(condition): ConditionV2[] {
        return condition.op === 'AND' ? condition.conditions.flatMap(flatten) : [condition];
    });
    return new Map(atoms.map((condition) => {
        const base = condition.op === 'NOT' ? condition.condition : condition;
        const boolean = base.op === 'EQ' && 'value' in base && typeof base.value === 'boolean';
        const positive = (condition.op !== 'NOT') === (!boolean || base.value === true);
        return [`${positive ? '+' : '-'}${JSON.stringify(boolean ? { ...base, value: true } : base)}`, condition];
    }));
}

export function any(alternatives: ConditionV2[][]): ConditionV2[] {
    if (alternatives.length === 1) return alternatives[0];
    const signature = (row: Term) => JSON.stringify([...row.keys()].sort());
    let rows = [...new Map(alternatives.map((guard) => {
        const row = term(guard);
        return [signature(row), row];
    })).values()];
    // Combine terms that differ only in one complementary literal.
    for (;;) {
        const used = new Set<Term>();
        const combined = new Map<string, Term>();
        const indexed = new Map(rows.map((row) => [signature(row), row]));
        for (const row of rows) {
            for (const key of row.keys()) {
                const rest = new Map(row);
                rest.delete(key);
                const otherKey = `${key.startsWith('+') ? '-' : '+'}${key.slice(1)}`;
                const other = indexed.get(JSON.stringify([...rest.keys(), otherKey].sort()));
                if (other && !row.has(otherKey)) {
                    used.add(row);
                    used.add(other);
                    combined.set(signature(rest), rest);
                }
            }
        }
        if (!combined.size) break;
        for (const row of rows) if (!used.has(row)) combined.set(signature(row), row);
        rows = [...combined.values()];
    }

    function factor(terms: Term[]): ConditionV2[] {
        if (terms.some((row) => row.size === 0)) return [];
        if (terms.length === 1) return [...terms[0].values()];
        const counts = new Map<string, { condition: ConditionV2; count: number }>();
        for (const row of terms) for (const [key, condition] of row) {
            const observed = counts.get(key);
            if (observed) observed.count++;
            else counts.set(key, { count: 1, condition });
        }
        const shared = [...counts].filter(([, { count }]) => count === terms.length);
        if (shared.length) {
            for (const row of terms) for (const [key] of shared) row.delete(key);
            return [...shared.map(([, { condition }]) => condition), ...factor(terms)];
        }
        let pivot: string | undefined;
        let frequency = 1;
        for (const [key, { count }] of counts) if (count > frequency) { pivot = key; frequency = count; }
        if (pivot === undefined) return [{ op: 'OR', conditions: terms.map((row) => all([...row.values()])) }];
        const withPivot = terms.filter((row) => row.has(pivot!));
        const withoutPivot = terms.filter((row) => !row.has(pivot!));
        return [{ op: 'OR', conditions: [all(factor(withPivot)), all(factor(withoutPivot))] }];
    }
    return factor(rows);
}

export function areExclusive(guards: readonly ConditionV2[][]): boolean {
    const partitions: Clause[][] = [];
    for (const guard of guards) {
        const next = clauses(all(guard));
        if (!next || partitions.some((earlier) => earlier.some((a) => next.some((b) =>
            !a.some((first) => b.some((second) => contradicts(first, second))))))) return false;
        partitions.push(next);
    }
    return true;
}
