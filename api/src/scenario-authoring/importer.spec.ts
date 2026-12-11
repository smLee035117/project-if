import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { compileScenario } from './compiler.js';
import { importScenario } from './importer.js';

const pilot = fileURLToPath(new URL('../../scenario-examples/absence-pilot.json', import.meta.url));

describe('lossless ScenarioV2 import', () => {
    let scratch: string;

    beforeEach(async () => {
        scratch = await mkdtemp(join(tmpdir(), 'project-if-import-test-'));
    });

    afterEach(async () => {
        await rm(scratch, { recursive: true, force: true });
    });

    it('preserves values, optional field presence, and the order of runtime arrays', async () => {
        const original = JSON.parse(await readFile(pilot, 'utf8'));
        original.title = '  9번 방 #2: "마이크"\r\n\n마지막 줄  \n\n';
        original.scenes[0].actions[0].text = '119';
        original.scenes[0].actions[0].outcomes[0].resultText = 'true';
        original.timeEvents = [];
        original.extension = JSON.parse('{"<<":null,"__proto__":{"list":["true",true,"119",119,""]}}');
        const input = join(scratch, 'input.json');
        const inputJson = `${JSON.stringify(original).slice(0, -1)},"signedZero":-0}`;
        await writeFile(input, inputJson);

        const imported = await importScenario(input, join(scratch, 'source'));
        const compiled = await compileScenario(imported.manifestPath);
        expect(JSON.parse(compiled.json)).toStrictEqual(JSON.parse(inputJson));
        expect(imported).toMatchObject({ scenes: 3, actions: 5, endings: 1 });
        expect((await readdir(join(scratch, 'source'))).sort()).toEqual(['endings', 'manifest.yaml', 'scenes', 'state.yaml', 'time-events.yaml', 'timeline.yaml']);
    });

    it('leaves an existing destination and its files untouched', async () => {
        const existing = join(scratch, 'manifest.yaml');
        await writeFile(existing, 'original');
        await expect(importScenario(pilot, scratch)).rejects.toMatchObject({ code: 'EEXIST' });
        expect(await readFile(existing, 'utf8')).toBe('original');
        expect(await readdir(scratch)).toEqual(['manifest.yaml']);
    });
});
