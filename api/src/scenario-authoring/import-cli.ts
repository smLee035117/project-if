import { importScenario } from './importer.js';

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.length !== 2) {
        throw new Error('사용법: npm run scenario:import -- <ScenarioV2.json> <새 원본 디렉터리>');
    }
    const result = await importScenario(args[0], args[1]);
    console.log(`무손실 왕복 일치 ${JSON.stringify(result)}`);
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
});
