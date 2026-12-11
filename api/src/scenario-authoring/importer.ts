import { mkdir, open, readFile, rmdir, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { stringify } from 'yaml';

import { validateScenarioV2 } from '../plays/scenario-validator-v2.js';
import { compileScenario } from './compiler.js';

function firstDifference(original: unknown, output: unknown, path = '$'): string | undefined {
    if (Object.is(original, output)) return undefined;
    if (Array.isArray(original)) {
        if (!Array.isArray(output) || original.length !== output.length) return path;
        for (const [index, entry] of original.entries()) {
            const difference = firstDifference(entry, output[index], `${path}[${index}]`);
            if (difference !== undefined) return difference;
        }
        return undefined;
    }
    if (!original || typeof original !== 'object' || !output || typeof output !== 'object' || Array.isArray(output)) return path;
    const result = output as Record<string, unknown>;
    for (const [key, value] of Object.entries(original)) {
        const member = `${path}[${JSON.stringify(key)}]`;
        if (!Object.hasOwn(result, key)) return member;
        const difference = firstDifference(value, result[key], member);
        if (difference !== undefined) return difference;
    }
    const extra = Object.keys(result).find((key) => !Object.hasOwn(original, key));
    return extra === undefined ? undefined : `${path}[${JSON.stringify(extra)}]`;
}

export async function importScenario(inputFile: string, outputDirectory: string) {
    const input = resolve(inputFile);
    const json = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(input));
    const original: unknown = JSON.parse(json);
    validateScenarioV2(original);
    const { initialState, scenes, endings, timeline, timeEvents, ...runtime } = original;
    const directory = resolve(outputDirectory);
    // Reserve a new directory exclusively. A failed import only removes files it created.
    await mkdir(directory);
    const madeDirectories = [directory];
    const madeFiles: string[] = [];

    async function write(name: string, data: unknown): Promise<string> {
        const path = join(directory, name);
        const yaml = stringify(data, {
            defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'QUOTE_DOUBLE',
            lineWidth: 0, doubleQuotedMinMultiLineLength: Infinity,
        });
        const file = await open(path, 'wx');
        madeFiles.push(path);
        try {
            await file.writeFile(yaml, 'utf8');
        } finally {
            await file.close();
        }
        return name;
    }

    async function writeEntries(folder: 'scenes' | 'endings', entries: { id: string }[]): Promise<string[]> {
        const subdirectory = join(directory, folder);
        await mkdir(subdirectory);
        madeDirectories.push(subdirectory);
        const filenames: string[] = [];
        for (const [index, entry] of entries.entries()) {
            const identifier = entry.id.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 48);
            const sequence = String(index + 1).padStart(3, '0');
            filenames.push(await write(`${folder}/${sequence}-${identifier}.yaml`, entry));
        }
        return filenames;
    }

    try {
        const files = {
            state: await write('state.yaml', initialState),
            scenes: await writeEntries('scenes', scenes),
            endings: await writeEntries('endings', endings),
            ...(timeline !== undefined && { timeline: await write('timeline.yaml', timeline) }),
            ...(timeEvents !== undefined && { timeEvents: await write('time-events.yaml', timeEvents) }),
        };
        const manifestPath = join(directory, await write('manifest.yaml', { format: 'scenario-v2-lossless', runtime, files }));
        const compiled = await compileScenario(manifestPath);
        const difference = firstDifference(original, JSON.parse(compiled.json));
        if (difference !== undefined) throw new Error(`${input} [ROUNDTRIP_MISMATCH] ${difference}에서 컴파일 결과가 입력과 다릅니다.`);
        return {
            manifestPath, scenes: scenes.length, endings: endings.length,
            actions: scenes.reduce((count, scene) => count + scene.actions.length, 0),
        };
    } catch (failure) {
        await Promise.allSettled(madeFiles.map((path) => unlink(path)));
        for (const path of madeDirectories.reverse()) await rmdir(path).catch(() => undefined);
        throw failure;
    }
}
