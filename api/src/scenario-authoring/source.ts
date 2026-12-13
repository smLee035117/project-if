import { readFile } from 'node:fs/promises';
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument, type Node } from 'yaml';

export type SourceLocation = { file: string; line: number; col: number };
export type SourceReference = {
    kind: 'condition' | 'action' | 'outcomes';
    name: string;
    use: SourceLocation;
    definition: SourceLocation;
};
type Scalar = string | number | boolean | null;

export type SourceNode = {
    location: SourceLocation;
    value: Scalar | SourceNode[] | ReadonlyMap<string, SourceNode>;
    textStyle?: 'literal' | 'quoted' | 'unsafe';
    references?: readonly SourceReference[];
    localOverride?: true;
};

export type AuthoringDiagnostic = {
    code: string;
    message: string;
    location: SourceLocation;
    related?: SourceLocation;
    status?: 'confirmed' | 'potential' | 'unverified' | 'notice';
    analysis?: {
        check: 'fragment' | 'duration' | 'effect';
        limitation: 'axis-limit' | 'unsupported-comparison';
        relatedFieldPath?: string;
    };
    context?: {
        fieldPath: string;
        sceneId?: string;
        actionId?: string;
        references?: readonly SourceReference[];
    };
};

export class AuthoringError extends Error {
    readonly diagnostic: AuthoringDiagnostic;

    constructor(diagnostic: AuthoringDiagnostic) {
        super(formatDiagnostic(diagnostic));
        this.diagnostic = { status: 'confirmed', ...diagnostic };
    }
}

export function formatDiagnostic({ code, message, location, related, status, context }: AuthoringDiagnostic): string {
    const position = ({ file, line, col }: SourceLocation) => `${file}:${line}:${col}`;
    const details = [
        context?.sceneId && `장면 ${context.sceneId}`,
        context?.actionId && `행동 ${context.actionId}`,
        context?.fieldPath && `필드 ${context.fieldPath}`,
        context?.references?.map(({ kind, name }) => `${kind === 'condition' ? '조건' : kind === 'action' ? '공통 행동' : '공통 결과'} ${name}`).join(' → '),
    ].filter(Boolean);
    const qualifier = status && status !== 'confirmed' ? ` [${status}]` : '';
    return `${position(location)} [${code}]${qualifier} ${message}${details.length ? ` (${details.join(' · ')})` : ''}${related ? ` (관련 정의 ${position(related)})` : ''}`;
}

export function fail(node: SourceNode, code: string, message: string): never {
    throw new AuthoringError({ code, message, location: node.location });
}

export async function readSource(file: string, reference?: SourceNode): Promise<SourceNode> {
    const root: SourceNode = { value: null, location: { file, line: 1, col: 1 } };
    let content: string;
    try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file));
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        fail(reference ?? root, 'SOURCE_FILE', detail);
    }

    const lines = new LineCounter();
    const document = parseDocument(content, { lineCounter: lines, version: '1.2', schema: 'core', prettyErrors: false });
    const problem = document.errors[0] ?? document.warnings[0];
    if (problem) {
        fail({ ...root, location: { file, ...lines.linePos(problem.pos[0]) } }, 'YAML', problem.message);
    }

    function readNode(node: Node | null, parent: SourceLocation): SourceNode {
        const location = node?.range ? { file, ...lines.linePos(node.range[0]) } : parent;
        const at = { value: null, location };
        if (node === null) return at;
        if (isAlias(node) || node.tag || ('anchor' in node && node.anchor)) {
            fail(at, 'YAML', 'YAML 별칭, 앵커, 명시적 태그는 사용할 수 없습니다.');
        }
        if (isMap(node)) {
            const fields = new Map<string, SourceNode>();
            for (const pair of node.items) {
                const key = readNode(pair.key as Node | null, location);
                if (typeof key.value !== 'string' || (key.value === '<<' && key.textStyle === 'unsafe')) {
                    fail(key, 'YAML_KEY', '매핑 키는 병합 키 이외의 문자열이어야 합니다.');
                }
                fields.set(key.value, readNode(pair.value as Node | null, key.location));
            }
            return { location, value: fields };
        }
        if (isSeq(node)) return { location, value: node.items.map((item) => readNode(item as Node | null, location)) };
        if (isScalar(node)) {
            const { value } = node;
            if (value === null || typeof value === 'string' || typeof value === 'boolean' ||
                (typeof value === 'number' && Number.isFinite(value))) {
                const quoted = (node.type === 'QUOTE_SINGLE' || node.type === 'QUOTE_DOUBLE') && node.range &&
                    lines.linePos(node.range[1] - 1).line === location.line;
                const textStyle = node.type === 'BLOCK_LITERAL' ? 'literal' : quoted ? 'quoted' : 'unsafe';
                return { location, value, textStyle };
            }
        }
        return fail(at, 'YAML_VALUE', '문자열, 유한한 숫자, 불리언, null, 매핑 또는 배열이 필요합니다.');
    }

    return readNode(document.contents, root.location);
}

export function fields(node: SourceNode, allowed?: readonly string[]): Map<string, SourceNode> {
    if (!(node.value instanceof Map)) fail(node, 'SOURCE_SHAPE', '매핑이 필요합니다.');
    const result = new Map<string, SourceNode>(node.value);
    for (const [key, value] of result) {
        if (allowed && !allowed.includes(key)) fail(value, 'SOURCE_FIELD', `알 수 없는 필드 ${key}`);
    }
    return result;
}

export function required(map: ReadonlyMap<string, SourceNode>, key: string, parent: SourceNode): SourceNode {
    return map.get(key) ?? fail(parent, 'SOURCE_FIELD', `필수 필드 ${key}가 없습니다.`);
}

export function items(node: SourceNode): SourceNode[] {
    if (!Array.isArray(node.value)) fail(node, 'SOURCE_SHAPE', '배열이 필요합니다.');
    return node.value;
}

export function string(node: SourceNode): string {
    if (typeof node.value !== 'string' || node.value.trim() === '') fail(node, 'SOURCE_SHAPE', '비어 있지 않은 문자열이 필요합니다.');
    return node.value;
}

const textPaths = [
    /^title$/,
    /^scenes\[\d+\]\.(?:location|description|actions\[\d+\]\.(?:text|outcomes\[\d+\]\.resultText))$/,
    /^endings\[\d+\]\.(?:title|description)$/,
    /^(?:scenes|endings)\[\d+\]\.(?:narratives|fragments)\[\d+\]\.text$/,
    /^(?:timeline\[\d+\]\.description|(?:timeline|timeEvents)\[\d+\]\.narration\.text)$/,
    /^initialState\.knowledge\.knownFacts\[\d+\]$/,
];

function assertText(node: SourceNode, path: string, references: readonly SourceReference[]): void {
    if (typeof node.value === 'string' && node.textStyle !== 'unsafe') return;
    throw new AuthoringError({
        code: 'TEXT_STYLE', message: '콘텐츠 문자열은 한 줄 따옴표 또는 리터럴 블록(|-, |, |+)으로 작성해야 합니다.',
        location: references[0]?.use ?? node.location,
        ...(references.length && { related: node.location }),
        context: { fieldPath: path, references },
    });
}

export function emit(
    node: SourceNode,
    locations: Map<string, SourceLocation>,
    usages: Map<string, readonly SourceReference[]>,
    path = '',
    inherited: readonly SourceReference[] = [],
    fact = false,
): unknown {
    const parentReferences = node.localOverride ? [] : inherited;
    const references = node.references ? [...parentReferences, ...node.references] : parentReferences;
    locations.set(path, node.location);
    if (references.length) usages.set(path, references);
    if (fact || textPaths.some((pattern) => pattern.test(path))) assertText(node, path, references);
    const value = node.value;
    if (value instanceof Map) {
        const type = value.get('type')?.value;
        const hasFact = (type === 'APPEND_UNIQUE' || type === 'REMOVE') && value.get('path')?.value === 'knowledge.knownFacts';
        return Object.fromEntries([...value.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((key) => [
            key, emit(value.get(key)!, locations, usages, path ? `${path}.${key}` : key, references, key === 'value' && hasFact),
        ]));
    }
    if (Array.isArray(value)) return value.map((item, index) => emit(item, locations, usages, `${path}[${index}]`, references));
    return node.value;
}

export function nearestPath(locations: ReadonlyMap<string, unknown>, path: string): string {
    let current = path;
    while (current && !locations.has(current)) {
        const index = /\[\d+\]$/.exec(current)?.index ?? current.lastIndexOf('.');
        current = index < 0 ? '' : current.slice(0, index);
    }
    return current;
}

export function locationFor(locations: ReadonlyMap<string, SourceLocation>, path: string): SourceLocation {
    return locations.get(nearestPath(locations, path))!;
}
