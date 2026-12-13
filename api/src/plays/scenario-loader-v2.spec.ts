import { afterEach, describe, it, expect, vi } from 'vitest';
import {
    loadScenarioV2,
    listScenariosV2,
    ScenarioVersionNotFoundError,
 } from './scenario-loader-v2.js';
import { ScenarioNotFoundError } from './scenario-not-found-error.js';
import { scenarioRegistry } from './scenario-registry-v2.js';

import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { buildPlayViewV2 } from './play-view-builder-v2.js';

describe('loadScenarioV2', () => {
    it('등록된 V2 시나리오를 불러온다', async () => {
        const scenario = await loadScenarioV2('office_fire_01');

        expect(scenario.schemaVersion).toBe(2);
        expect(scenario.scenarioId).toBe('office_fire_01');
        expect(scenario.scenes.length).toBeGreaterThan(0);
    });

    it('등록되지 않은 시나리오를 거부한다', async () => {
        await expect(
            loadScenarioV2('unknown_scenario'),
        ).rejects.toBeInstanceOf(ScenarioNotFoundError);
    });

    it('명시한 미등록 버전은 현재 파일로 대체하지 않는다', async () => {
        await expect(loadScenarioV2('absence_01', 'missing-version')).rejects.toMatchObject({
            scenarioId: 'absence_01', version: 'missing-version',
        });
        await expect(loadScenarioV2('absence_01', 'constructor')).rejects.toBeInstanceOf(ScenarioVersionNotFoundError);
    });

    it('등록한 파일에 버전이 일치하지 않거나 파일이 없으면 거부한다', async () => {
        const saved = scenarioRegistry.absence_01;
        scenarioRegistry.absence_01 = { ...saved, versions: { ...saved.versions,
            'wrong-header': 'absence_01.json', 'missing-file': 'absence-phase6-missing.json' } };
        try {
            await expect(loadScenarioV2('absence_01', 'wrong-header')).rejects.toThrow(/시나리오 버전이 일치하지 않습니다/);
            await expect(loadScenarioV2('absence_01', 'missing-file')).rejects.toBeInstanceOf(ScenarioVersionNotFoundError);
            await expect(loadScenarioV2('absence_01')).resolves.toMatchObject({ version: saved.currentVersion });
        } finally {
            scenarioRegistry.absence_01 = saved;
        }
    });


    it.each([
        'office_fire_01',
        'absence_01',
    ])('%s 시나리오를 로딩하고 초기 장면을 구성한다', async (scenarioId) => {
    const scenario = await loadScenarioV2(scenarioId);

    const playData = createInitialPlayDataV2(
        scenario,
        1,
        0,
    );

    const view = buildPlayViewV2(playData, scenario);

    expect(view.scenarioId).toBe(scenarioId);
    expect(view.currentSceneId).toBe(scenario.initialSceneId);
    expect(view.sceneDescription.length).toBeGreaterThan(0);
    expect(view.actions.length).toBeGreaterThan(0);
    });

});

describe('listScenariosV2', () => {

    it('공개된 시나리오만 반환한다', async () => {
        const scenarios = await listScenariosV2();

        expect(scenarios.map(scenario => scenario.scenarioId))
            .toEqual(['office_fire_01', 'absence_01']);
    });

    it('시나리오의 제목과 버전이 실제 JSON과 일치한다', async () => {
        const scenarios = await listScenariosV2();

        for (const scenario of scenarios) {
            const original = await loadScenarioV2(scenario.scenarioId);

            expect(scenario).toEqual({
                scenarioId: original.scenarioId,
                title: original.title,
                version: original.version,
            });
        }
    });

    it('비공개 게임 데이터를 반환하지 않는다', async () => {
        const scenarios = await listScenariosV2();

        for (const scenario of scenarios) {
            expect(Object.keys(scenario).sort()).toEqual([
                'scenarioId',
                'title',
                'version',
            ]);
        }
    });

    describe('읽지 못하는 시나리오가 있을 때', () => {
        const saved = { ...scenarioRegistry };

        function breakScenario(id: string): void {
            scenarioRegistry[id] = {
                ...saved[id],
                versions: { [saved[id].currentVersion]: 'missing-file.json' },
            };
        }

        afterEach(() => {
            Object.assign(scenarioRegistry, saved);
            vi.restoreAllMocks();
        });

        it('해당 작품만 제외하고 오류를 기록한다', async () => {
            const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
            breakScenario('absence_01');

            expect((await listScenariosV2()).map(scenario => scenario.scenarioId))
                .toEqual(['office_fire_01']);
            expect(errorLog).toHaveBeenCalledExactlyOnceWith(
                expect.stringContaining('absence_01'),
                expect.any(ScenarioVersionNotFoundError),
            );
        });

        it('모두 읽지 못하면 빈 목록 대신 오류를 낸다', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            breakScenario('absence_01');
            breakScenario('office_fire_01');

            await expect(listScenariosV2())
                .rejects.toBeInstanceOf(ScenarioVersionNotFoundError);
        });
    });

    it('false를 전달하면 공개 시나리오만 반환한다', async () => {
        const scenarios = await listScenariosV2(false);

        expect(scenarios.map(scenario => scenario.scenarioId))
            .toEqual(['office_fire_01', 'absence_01']);
    });

    it('true를 전달하면 비공개 시나리오도 반환한다', async () => {
        const office = scenarioRegistry.office_fire_01;
        scenarioRegistry.office_fire_01 = { ...office, published: false };

        try {
            expect((await listScenariosV2()).map(scenario => scenario.scenarioId))
                .toEqual(['absence_01']);
            expect((await listScenariosV2(true)).map(scenario => scenario.scenarioId))
                .toEqual(['office_fire_01', 'absence_01']);
        } finally {
            scenarioRegistry.office_fire_01 = office;
        }
    });

});
