import { deepStrictEqual, equal } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import { validateScenarioV2 } from '../plays/scenario-validator-v2.js';
import type { ScenarioV2 } from '../plays/types/scenario-v2.js';
import { writeAbsenceSource } from './absence-source.js';
import { automateTracking, composeParagraphs, computeDurations, factorEffects, groupBy, narrateObservedAlarm } from './absence-transforms.js';
import { compileScenario, stringifyScenarioJson } from './compiler.js';
import { importScenario } from './importer.js';

export const baselineSha256 = '3d7bb68cdacde579fdcafdee250bc2897047ee4773980d0a1d78657823a68add';
export const baselineVersion = '0.6.0-candidate.8.1';
export const candidateVersion = '0.6.0';

function repeated(keys: string[]) {
    const unique = new Set(keys).size;
    return { total: keys.length, unique, duplicates: keys.length - unique };
}

function signature(value: unknown): string {
    return JSON.stringify(value, (_key, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
        ? Object.fromEntries(Object.keys(entry).sort().map((key) => [key, entry[key]])) : entry);
}

function measure(scenario: ScenarioV2, json: string) {
    const { scenes, endings, timeline, timeEvents } = scenario;
    const actions = scenes.flatMap(({ actions }) => actions);
    const outcomes = actions.flatMap(({ outcomes }) => outcomes);
    const effects = [...outcomes.flatMap(({ effects }) => effects), ...(timeline ?? []).flatMap(({ effects }) => effects),
        ...(timeEvents ?? []).flatMap(({ effects }) => effects)];
    const predicates: string[] = [];
    function collect(value: unknown): void {
        if (value === null || typeof value !== 'object') return;
        if ('op' in value) predicates.push(signature(value));
        for (const part of Object.values(value)) collect(part);
    }
    collect(scenario);
    const narratives = [...scenes.flatMap(({ description, narratives, fragments }) => [description, ...(narratives ?? []).map(({ text }) => text),
        ...(fragments ?? []).map(({ text }) => text)]),
    ...endings.flatMap(({ description, narratives, fragments }) => [description, ...(narratives ?? []).map(({ text }) => text),
        ...(fragments ?? []).map(({ text }) => text)])].filter((text): text is string => Boolean(text));
    const results = outcomes.map(({ resultText }) => resultText).filter(Boolean);
    const choices = actions.map(({ text }) => text);
    const outcomeArrays = groupBy(actions, ({ outcomes }) => signature(outcomes));
    const actionBodies = groupBy(actions, ({ id: _id, text: _text, ...rest }) => signature(rest));
    return {
        version: scenario.version, files: 1, lines: json.split('\n').length - 1, bytes: Buffer.byteLength(json),
        scenes: scenes.length, endings: endings.length, actions: actions.length, outcomes: outcomes.length,
        conditions: repeated(predicates), effects: repeated(effects.map(signature)),
        narratives: repeated(narratives), choices: repeated(choices), results: repeated(results),
        repeatedOutcomeArrays: [...outcomeArrays.values()].filter((group) => group.length > 1).reduce((sum, group) => sum + group.length, 0),
        repeatedActionBodies: [...actionBodies.values()].filter((group) => group.length > 1).reduce((sum, group) => sum + group.length, 0),
        fragmentedScenes: scenes.filter(({ fragments }) => fragments).length,
        fragmentedEndings: endings.filter(({ fragments }) => fragments).length,
        dynamicActions: actions.filter(({ duration }) => duration).length,
        conditionalEffects: effects.filter(({ when }) => when !== undefined).length,
    };
}

export async function migrateAbsence(baselinePath: string, sourceDirectory: string, evidenceDirectory: string) {
    const migrationStarted = performance.now();
    const originalBytes = await readFile(baselinePath);
    equal(createHash('sha256').update(originalBytes).digest('hex'), baselineSha256, 'Unexpected input bytes for the pinned absence migration');
    const original: unknown = JSON.parse(originalBytes.toString('utf8'));
    validateScenarioV2(original);
    equal(original.version, baselineVersion);
    const evidence = resolve(evidenceDirectory);
    await mkdir(evidence);
    const imported = await importScenario(baselinePath, join(evidence, 'baseline-source'));
    const baseline = await compileScenario(imported.manifestPath);
    deepStrictEqual(JSON.parse(baseline.json), original);
    const stages: Record<string, ReturnType<typeof measure>> = { original: measure(original, originalBytes.toString('utf8')) };
    const runtimeValidatorMs: Record<string, number> = {};

    async function checkpoint(name: string, stage: ScenarioV2) {
        const start = performance.now();
        validateScenarioV2(stage);
        runtimeValidatorMs[name] = Math.round(performance.now() - start);
        const json = `${stringifyScenarioJson(stage)}\n`;
        await writeFile(join(evidence, `${name}.json`), json, { flag: 'wx' });
        stages[name] = measure(stage, json);
        return stage;
    }
    await checkpoint('00-baseline', baseline.scenario);
    const paragraphs = await checkpoint('01-paragraphs', composeParagraphs(baseline.scenario));
    const effects = await checkpoint('02-conditional-effects', factorEffects(paragraphs));
    const { scenario: dynamic, mappings } = computeDurations(effects);
    await checkpoint('03-durations', dynamic);
    const tracking = await checkpoint('04-automatic-tracking', automateTracking(dynamic));
    const observed = await checkpoint('05-observed-events', narrateObservedAlarm(tracking, mappings));
    const candidate = { ...observed, version: candidateVersion };
    const source = await writeAbsenceSource(candidate, resolve(sourceDirectory));
    const start = performance.now();
    const compiled = await compileScenario(source.manifestPath);
    const compileMs = Math.round(performance.now() - start);
    deepStrictEqual(JSON.parse(compiled.json), candidate);
    await checkpoint('06-compiled', compiled.scenario);
    const mappingJson = `${JSON.stringify(mappings, null, 2)}\n`;
    await writeFile(join(evidence, 'action-id-map.json'), mappingJson, { flag: 'wx' });
    await writeFile(join(resolve(sourceDirectory), 'action-id-map.json'), mappingJson, { flag: 'wx' });
    const diagnostics: Record<string, number> = {};
    for (const { code } of compiled.diagnostics) diagnostics[code] = (diagnostics[code] ?? 0) + 1;
    const summary = { baselineSha256, baselineVersion, stages, source, compileMs, runtimeValidatorMs,
        migrationMs: Math.round(performance.now() - migrationStarted), diagnostics };
    await writeFile(join(evidence, 'metrics.json'), `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx' });
    return { source, compileMs, evidence, actionsMapped: mappings.length, diagnostics: summary.diagnostics };
}

if (import.meta.main) {
    const [baseline, source, evidence] = process.argv.slice(2);
    if (process.argv.length !== 5) {
        console.error('Usage: npm run scenario:migrate-absence -- <legacy JSON> <new source directory> <new evidence directory>');
        process.exitCode = 1;
    } else {
        migrateAbsence(baseline, source, evidence).then((summary) => console.log(JSON.stringify(summary))).catch((error: unknown) => {
            console.error(error);
            process.exitCode = 1;
        });
    }
}
