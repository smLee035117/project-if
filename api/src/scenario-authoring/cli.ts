import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { compileScenario } from './compiler.js';
import { exploreScenario } from './explore.js';
import { AuthoringError, formatDiagnostic, locationFor } from './source.js';

function limit(value: string | undefined, flag: string, fallback: number): number {
    if (value === undefined) return fallback;
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(`${flag}에는 안전한 정수를 지정해야 합니다.`);
    return Number(value);
}

export async function runCompilerCli(args: string[]): Promise<void> {
    const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
            check: { type: 'boolean' }, strict: { type: 'boolean' }, explore: { type: 'boolean' },
            'max-states': { type: 'string' }, 'max-depth': { type: 'string' }, 'coverage-details': { type: 'boolean' },
        },
    });
    const [manifest, output] = positionals;
    if (positionals.length !== 2 || extname(output) !== '.json') {
        throw new Error('사용법: npm run scenario:compile -- <manifest.yaml> <output.json> [--check] [--strict] [--explore] [--max-states N] [--max-depth N] [--coverage-details]');
    }
    const compiled = await compileScenario(manifest);
    for (const diagnostic of compiled.diagnostics) console.warn(formatDiagnostic(diagnostic));
    if (values.explore || values.strict || values['max-states'] !== undefined || values['max-depth'] !== undefined || values['coverage-details']) {
        const { coverage, ...summary } = exploreScenario(compiled, {
            maxStates: limit(values['max-states'], '--max-states', 256), maxDepth: limit(values['max-depth'], '--max-depth', 16),
        });
        const reported = values['coverage-details'] ? coverage : Object.fromEntries(Object.entries(coverage)
            .map(([key, { checked, total }]) => [key, { checked: checked.length, total }]));
        console.log(`경로 검증 ${JSON.stringify({ ...summary, coverage: reported })}`);
        if (summary.truncated) {
            const diagnostic = { code: 'EXPLORATION_INCOMPLETE', status: 'unverified' as const,
                message: '탐색 한도에 도달했습니다. 미탐색 경로가 남아 있습니다.', location: locationFor(compiled.locations, '') };
            if (values.strict) throw new AuthoringError(diagnostic);
            console.warn(formatDiagnostic(diagnostic));
        }
    }
    const destination = resolve(output);
    if (values.check) {
        const existing = await readFile(destination).catch(() => undefined);
        if (!existing?.equals(Buffer.from(compiled.json, 'utf8'))) throw new Error(`${destination} [GENERATED_DRIFT] 원본에서 JSON을 다시 생성하세요.`);
        console.log(`생성물 일치 ${destination}`);
        return;
    }

    await mkdir(dirname(destination), { recursive: true });
    const temporary = `${destination}.${randomUUID()}.tmp`;
    try {
        await writeFile(temporary, compiled.json, { encoding: 'utf8', flag: 'wx' });
        await rename(temporary, destination);
    } finally {
        await rm(temporary, { force: true });
    }
    console.log(`컴파일 완료 ${destination}`);
}

if (import.meta.main) {
    runCompilerCli(process.argv.slice(2)).catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    });
}
