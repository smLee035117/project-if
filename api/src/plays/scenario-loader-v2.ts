
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { ScenarioV2 } from './types/scenario-v2.js';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import { ScenarioNotFoundError } from './scenario-not-found-error.js';

import { scenarioRegistry } from './scenario-registry-v2.js';

export interface ScenarioSummaryV2 {
    scenarioId: string;
    title: string;
    version: string;
}

export class ScenarioVersionNotFoundError extends Error {
    constructor(readonly scenarioId: string, readonly version: string, cause?: unknown) {
        super(`시나리오 버전을 찾을 수 없습니다: ${scenarioId}@${version}`, { cause });
    }
}

export async function listScenariosV2(
    includeUnpublished: boolean = false,
): Promise<ScenarioSummaryV2[]> {

    const publishedEntries = Object.entries(scenarioRegistry)
        .filter(([, registration]) => includeUnpublished || registration.published);

    const results = await Promise.allSettled(
        publishedEntries.map(async ([id]) => {
            const scenario = await loadScenarioV2(id);

            return {
                scenarioId: scenario.scenarioId,
                title: scenario.title,
                version: scenario.version,
            };
        }),
    );

    const summaries: ScenarioSummaryV2[] = [];
    const errors: unknown[] = [];

    results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
            summaries.push(result.value);
            return;
        }

        errors.push(result.reason);
        console.error(
            `시나리오를 목록에서 제외했습니다: ${publishedEntries[index][0]}`,
            result.reason,
        );
    });

    // 하나도 읽지 못했다면 작품이 없는 것이 아니라 서버 장애이므로 오류로 알립니다.
    if (summaries.length === 0 && errors.length > 0) {
        throw errors[0];
    }

    return summaries;
}

export async function loadScenarioV2(
    scenarioId: string,
    version?: string,
): Promise<ScenarioV2> {

    if (!Object.hasOwn(scenarioRegistry, scenarioId)) {
        throw new ScenarioNotFoundError(scenarioId);
    }

    const registration = scenarioRegistry[scenarioId];
    const selected = version ?? registration.currentVersion;
    if (!Object.hasOwn(registration.versions, selected)) {
        throw new ScenarioVersionNotFoundError(scenarioId, selected);
    }

    const filePath = resolve(
        process.cwd(),
        '..',
        'data',
        registration.versions[selected],
    );

    const jsonText = await readFile(filePath, 'utf-8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') throw new ScenarioVersionNotFoundError(scenarioId, selected, error);
        throw error;
    });
    const scenario: unknown = JSON.parse(jsonText);

    validateScenarioV2(scenario);

    if (scenario.scenarioId !== scenarioId) {
        throw new Error(
            `시나리오 ID가 일치하지 않습니다: 요청=${scenarioId}, 파일=${scenario.scenarioId}`,
        );
    }

    if (scenario.version !== selected) {
        throw new Error(`시나리오 버전이 일치하지 않습니다: ${scenarioId}, 요청=${selected}, 파일=${scenario.version}`);
    }
    return scenario;
}
