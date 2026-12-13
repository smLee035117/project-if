import { parseArgs } from 'node:util';
import { compileScenario } from './compiler.js';

async function main() {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: { summary: { type: 'boolean' } } });
    const [manifest, kind, name] = positionals;
    if (positionals.length !== 3 || (kind !== 'condition' && kind !== 'action' && kind !== 'outcomes')) {
        throw new Error('사용법: npm run scenario:impact -- <manifest.yaml> <condition|action|outcomes> <name> [--summary]');
    }
    const { impact } = await compileScenario(manifest, { impact: { kind, name } });
    console.log(JSON.stringify(values.summary ? { target: impact!.target, counts: impact!.counts } : impact, null, 2));
}

if (import.meta.main) {
    main().catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    });
}
