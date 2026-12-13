import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { executeActionV2, selectOutcome } from '../plays/action-engine-v2.js';
import { createInitialPlayDataV2 } from '../plays/play-engine-v2.js';
import { buildPlayViewV2 } from '../plays/play-view-builder-v2.js';
import { compileScenario } from './compiler.js';
import { runCompilerCli } from './cli.js';
import { exploreScenario } from './explore.js';

const source = fileURLToPath(new URL('../../scenario-sources/absence-pilot/', import.meta.url));
const generated = fileURLToPath(new URL('../../scenario-examples/absence-pilot.json', import.meta.url));
const scratch: string[] = [];

async function copySources() {
    const directory = await mkdtemp(join(tmpdir(), 'if-authoring-'));
    scratch.push(directory);
    await cp(source, directory, { recursive: true });
    return directory;
}

async function edit(directory: string, name: string, update: (text: string) => string) {
    const path = join(directory, name);
    await writeFile(path, update(await readFile(path, 'utf8')), 'utf8');
}

afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(scratch.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('작성 원본 컴파일', () => {
    it('YAML만 있는 별도 디렉터리에서 바이트가 같은 실행 데이터를 만들고 CI에서 생성물을 검사한다', async () => {
        const copied = await copySources();
        const a = await compileScenario(join(source, 'manifest.yaml'));
        const b = await compileScenario(join(copied, 'manifest.yaml'));

        expect(a.json).toBe(b.json);
        expect(b.json).toBe(await readFile(generated, 'utf8'));
        expect(b.diagnostics).toEqual([]);
        expect(b.scenario.schemaVersion).toBe(2);
    });

    it('UTF-8 디코딩 결과가 같아도 생성 JSON의 바이트가 다르면 거부한다', async () => {
        const copy = await copySources();
        const manifest = join(copy, 'manifest.yaml');
        await edit(copy, 'manifest.yaml', (text) => text.replace(/^title:.*$/m, 'title: "\uFFFD"'));
        const compiled = await compileScenario(manifest);
        const output = join(copy, 'generated.json');
        const bytes = Buffer.from(compiled.json);
        const offset = bytes.indexOf(Buffer.from('\uFFFD'));
        expect(offset).toBeGreaterThan(0);
        const invalid = Buffer.concat([bytes.subarray(0, offset), Buffer.from([0xff]), bytes.subarray(offset + 3)]);
        expect(invalid.toString('utf8')).toBe(compiled.json);
        await writeFile(output, invalid);
        await expect(runCompilerCli([manifest, output, '--check'])).rejects.toThrow('[GENERATED_DRIFT]');
    });

    it('실제 엔진에서 동적 시간, 조건부 효과, 문단 조합, 사건 서술 및 자동 기록을 실행한다', async () => {
        const compiled = await compileScenario(join(source, 'manifest.yaml'));
        const { scenario } = compiled;
        const started = createInitialPlayDataV2(scenario, 1, 1);
        const regular = executeActionV2(started, scenario, 'regular_session').playData;
        const regularSong = executeActionV2(regular, scenario, 'song_until');
        expect(regularSong.playData.storyTimeMinutes).toBe(30);
        expect(regularSong.resultText).toBe('남은 이용시간을 쓰고 마이크를 내려놓는다.');
        expect(regularSong.playData.scenarioState.player).toMatchObject({ knowsAlarm: false, playedSong: true });

        const service = executeActionV2(started, scenario, 'service_session').playData;
        const sung = executeActionV2(service, scenario, 'song_until');
        expect(sung.playData.storyTimeMinutes).toBe(37);
        expect(sung.resultText).toBe('가방을 챙겨 유라와 공용홀로 나온다.\n경보음이 들리기 시작한다.');
        expect(sung.playData.scenarioState.player).toMatchObject({ minute: 37, previousScene: 'sing_loop', knowsAlarm: true });
        const north = buildPlayViewV2(sung.playData, scenario);
        expect(north.sceneDescription).toBe('북쪽 계단문 앞에 선다.\n\n\n\n유라가 곁에서 계단문을 살핀다.');
        expect(north.actions[0]).toMatchObject({ id: 'leave', text: '유라와 건물 밖으로 나간다.' });
        const ended = executeActionV2(sung.playData, scenario, 'leave').playData;
        expect(buildPlayViewV2(ended, scenario).ending?.description).toBe('길가에 서서 돌아온 길을 바라본다.\n\n유라가 먼저 입을 연다.');
        expect(ended.actionHistory?.at(-1)).toMatchObject({ actionId: 'leave', actionText: north.actions[0].text });
        expect(ended.scenarioState.player.previousScene).toBe('sing_loop');
        const report = exploreScenario(compiled);
        expect(report).toMatchObject({ states: 9, actions: 8, endings: ['E_LEFT'], truncated: false });
        expect(report.coverage.scenes).toEqual({ checked: ['counter', 'north', 'sing_loop'], total: 3 });
        expect(report.coverage.actions.checked).toHaveLength(5);
        expect(report.coverage.outcomes).toMatchObject({ total: 6, checked: expect.arrayContaining([
            { sceneId: 'sing_loop', actionId: 'song_until', outcomeIndex: 0 },
            { sceneId: 'sing_loop', actionId: 'song_until', outcomeIndex: 1 },
        ]) });
        expect(report.coverage.outcomes.checked).toHaveLength(6);
        expect(report.coverage.endings).toEqual({ checked: ['E_LEFT'], total: 1 });
        const limited = exploreScenario(compiled, { maxStates: 1 });
        expect(limited).toMatchObject({ states: 1, actions: 2, endings: [], truncated: true, limitsHit: ['states'] });
        expect(limited.coverage.scenes.checked).toEqual(['counter']);
        expect(exploreScenario(compiled, { maxDepth: 1 }).limitsHit).toEqual(['depth']);
    });

    it('공통 행동의 원문 한 군데를 수정하면 배치 두 곳의 결과문에 반영된다', async () => {
        const copy = await copySources();
        await edit(copy, 'actions.yaml', (text) => text.replace('유라와 밖으로 나온다.', '두 사람이 출입구를 지난다.'));

        const { scenario } = await compileScenario(join(copy, 'manifest.yaml'));

        const actions = scenario.scenes.flatMap((scene) => scene.actions.filter(({ id }) => id === 'leave'));
        expect(actions.map((action) => action.outcomes[0].resultText)).toEqual(Array(2).fill('두 사람이 출입구를 지난다.'));
        expect(actions.map((action) => action.text)).toEqual(['소지품을 챙겨 건물 밖으로 나간다.', '유라와 건물 밖으로 나간다.']);
    });

    it.each(['sing-loop', 'north'])('공통 행동 오류를 실제 %s 배치와 정의 모두에 연결한다', async (placement) => {
        const copy = await copySources();
        await edit(copy, 'actions.yaml', (text) => text.replace('  outcomes:', '  effects:\n    - { type: SET, path: player.missing, value: true }\n  outcomes:'));
        if (placement === 'north') {
            await edit(copy, 'scenes/sing-loop.yaml', (text) => text.replace('  - use: leave\n', ''));
            await edit(copy, 'scenes/north.yaml', (text) => text.replace('  - use: leave', '  - use: leave\n    id: leave_north'));
        }
        const usePath = join(copy, 'scenes', `${placement}.yaml`);
        const useLine = (await readFile(usePath, 'utf8')).split('\n').findIndex((line) => line.includes('use: leave')) + 1;

        await expect(compileScenario(join(copy, 'manifest.yaml'))).rejects.toMatchObject({ diagnostic: {
            code: 'SCENARIO_V2', status: 'confirmed', location: { file: usePath, line: useLine },
            related: { file: join(copy, 'actions.yaml'), line: 5 },
            context: {
                sceneId: placement === 'north' ? 'north' : 'sing_loop', actionId: placement === 'north' ? 'leave_north' : 'leave',
                fieldPath: expect.stringContaining('.outcomes[0].effects[0]'), references: [{ kind: 'action', name: 'leave' }],
            },
        } });
    });

    it.each([0, 1])('같은 이름 있는 조건의 %i번째 사용 위치를 정의와 함께 보고한다', async (badUse) => {
        const copy = await copySources();
        const name = 'scenes/north.yaml';
        let index = 0;
        await edit(copy, name, (text) => text.replace(/when: \[heard_alarm\]/g, (match) => index++ === badUse ? 'when: [alarm_active]' : match));
        const usePath = join(copy, name);
        const useLine = (await readFile(usePath, 'utf8')).split('\n').findIndex((line) => line.includes('[alarm_active]')) + 1;

        await expect(compileScenario(join(copy, 'manifest.yaml'))).rejects.toMatchObject({ diagnostic: {
            code: 'SCENARIO_V2', message: expect.stringContaining('비공개 world'),
            location: { file: usePath, line: useLine }, related: { file: join(copy, 'conditions.yaml'), line: 4 },
            context: { sceneId: 'north', fieldPath: `scenes[2].fragments[${badUse + 1}].when[0].path`,
                references: [{ kind: 'condition', name: 'alarm_active' }] },
        } });
    });

    it('행동의 중첩 조건 금지 오류에 사용 장면, 행동, 정의와 필드를 포함한다', async () => {
        const copy = await copySources();
        await edit(copy, 'scenes/sing-loop.yaml', (text) => text.replace('    duration:', '    when: [no_alarm]\n    duration:'));
        await expect(compileScenario(join(copy, 'manifest.yaml'))).rejects.toMatchObject({ diagnostic: {
            code: 'SCENARIO_V2', message: expect.stringContaining('비공개 world'),
            location: { file: join(copy, 'scenes', 'sing-loop.yaml'), line: 7 },
            related: { file: join(copy, 'conditions.yaml'), line: 4 },
            context: { sceneId: 'sing_loop', actionId: 'song_until', fieldPath: 'scenes[1].actions[0].when[0].condition',
                references: [{ kind: 'condition', name: 'no_alarm' }, { kind: 'condition', name: 'alarm_active' }] },
        } });
    });

    it('공통 행동 안에서 여러 조건을 거친 문맥 오류의 정의까지 추적한다', async () => {
        const copy = await copySources();
        const conditions = join(copy, 'conditions.yaml');
        await edit(copy, 'conditions.yaml', (text) => `${text}\nwrapped: { op: NOT, condition: alarm_active }\n`);
        await edit(copy, 'actions.yaml', (text) => text.replace('  outcomes:', '  when: [wrapped]\n  outcomes:'));
        await expect(compileScenario(join(copy, 'manifest.yaml'))).rejects.toMatchObject({ diagnostic: {
            code: 'SCENARIO_V2', location: { file: join(copy, 'scenes', 'sing-loop.yaml') },
            related: { file: conditions, line: 4 },
            context: { sceneId: 'sing_loop', actionId: 'leave', fieldPath: expect.stringContaining('.when[0].condition'), references: [
                { kind: 'action', name: 'leave' }, { kind: 'condition', name: 'wrapped' },
                { kind: 'condition', name: 'alarm_active', definition: { file: conditions, line: 4 } },
            ] },
        } });
    });

    it('알 수 없는 조건 이름을 사용 위치에서 거부한다', async () => {
        await expect(compileScenario(join(source, 'manifest.error-example.yaml'))).rejects.toMatchObject({ diagnostic: {
            code: 'CONDITION_REFERENCE', message: '정의되지 않은 조건 heard_alram',
            location: { file: join(source, 'diagnostics', 'north.yaml'), line: 4, col: 12 },
        } });
    });

    it('순환 조건과 YAML 앵커를 거부한다', async () => {
        const copy = await copySources();
        await writeFile(join(copy, 'conditions.yaml'), 'one: two\ntwo: one\n');
        await expect(compileScenario(join(copy, 'manifest.yaml'))).rejects.toMatchObject({ diagnostic: {
            code: 'CONDITION_CYCLE', message: '순환 조건 one → two → one',
        } });
        await writeFile(join(copy, 'conditions.yaml'), 'one: &ref { path: player.service, op: EQ, value: true }\ntwo: *ref\n');
        await expect(compileScenario(join(copy, 'manifest.yaml'))).rejects.toMatchObject({ diagnostic: { code: 'YAML' } });
    });

    it('배치하지 않은 공통 행동과 그 행동에서만 사용하는 조건을 알려 준다', async () => {
        const copy = await copySources();
        await edit(copy, 'conditions.yaml', (text) => `${text}unused_condition: service\n`);
        await edit(copy, 'actions.yaml', (text) => `${text}unused_action:\n  text: "미사용"\n  duration: 0\n  when: [unused_condition]\n  outcomes:\n    - end: E_LEFT\n`);
        const { diagnostics } = await compileScenario(join(copy, 'manifest.yaml'));
        expect(diagnostics.map(({ code, status, message }) => [code, status, message])).toEqual([
            ['UNUSED_DEFINITION', 'notice', '사용되지 않는 조건 unused_condition'],
            ['UNUSED_DEFINITION', 'notice', '사용되지 않는 공통 행동 unused_action'],
        ]);
    });

    it('원본 디렉터리 밖의 입력 참조를 읽기 전에 거부한다', async () => {
        const copy = await copySources();
        await edit(copy, 'manifest.yaml', (text) => text.replace('state: state.yaml', 'state: ../state.yaml'));
        await expect(compileScenario(join(copy, 'manifest.yaml'))).rejects.toMatchObject({ diagnostic: { code: 'SOURCE_FILE' } });
    });
});

describe('텍스트 표기 보존', () => {
    it.each([
        ['"9번 방 #2 마이크"', '9번 방 #2 마이크'],
        ['"유라: 오늘 괜찮아?"', '유라: 오늘 괜찮아?'],
        ["'유라가 ''괜찮아?''라고 묻는다.'", "유라가 '괜찮아?'라고 묻는다."],
        ['"119"', '119'],
        ['"true"', 'true'],
        ['"  [안내] \\"경보음\\"  "', '  [안내] "경보음"  '],
        ['"첫 줄\\n둘째 줄\\r\\n"', '첫 줄\n둘째 줄\r\n'],
        ['|2-\n    첫 줄  \n  둘째 줄', '  첫 줄  \n둘째 줄'],
        ['|\n  마지막 줄', '마지막 줄\n'],
        ['|+\n  마지막 줄\n\n', '마지막 줄\n\n\n'],
    ])('안전한 표기 %j의 문자열을 그대로 보존한다', async (yaml, expected) => {
        const copy = await copySources();
        await edit(copy, 'scenes/counter.yaml', (text) => text.replace(/^description:[^\r\n]*/m, () => `description: ${yaml}`));
        const compiled = await compileScenario(join(copy, 'manifest.yaml'));
        expect(compiled.scenario.scenes[0].description).toBe(expected);
        expect(JSON.parse(compiled.json).scenes[0].description).toBe(expected);
    });

    it.each([
        '9번 방 #2 마이크', '119', 'true', '첫 줄\n  둘째 줄', '>\n  첫 줄\n  둘째 줄', '"첫 줄\n  둘째 줄"',
        '유라: 오늘은 괜찮아?', "'괜찮아?' 유라가 묻는다.", '[안내] 경보', '- 경보음',
    ])('모호하거나 손실되는 텍스트 표기 %j를 거부한다', async (yaml) => {
        const copy = await copySources();
        await edit(copy, 'scenes/counter.yaml', (text) => text.replace(/^description:[^\r\n]*/m, () => `description: ${yaml}`));
        await expect(compileScenario(join(copy, 'manifest.yaml'))).rejects.toMatchObject({ diagnostic: {
            code: expect.stringMatching(/^(TEXT_STYLE|YAML)$/), status: 'confirmed', location: { file: join(copy, 'scenes', 'counter.yaml') },
        } });
    });
});

describe('공통 결과 목록', () => {
    async function useSharedExit() {
        const copy = await copySources();
        await edit(copy, 'manifest.yaml', (text) => text.replace('  sharedActions:', '  outcomeSets: outcomes.yaml\n  sharedActions:'));
        await edit(copy, 'actions.yaml', (text) => text.replace(/  outcomes:[\s\S]+/, '  outcomes: common_exit\n'));
        await writeFile(join(copy, 'outcomes.yaml'), 'common_exit:\n  - text: "유라와 밖으로 나온다."\n    end: E_LEFT\n');
        return copy;
    }

    it('기존 인라인 결과와 같은 JSON을 만들고 공통 행동에서도 참조할 수 있다', async () => {
        const copy = await useSharedExit();
        const compiled = await compileScenario(join(copy, 'manifest.yaml'));
        expect(compiled.json).toBe(await readFile(generated, 'utf8'));
        expect(compiled.diagnostics).toEqual([]);
    });

    it('사용 위치와 공통 결과의 정의 위치를 함께 표시하고 부분 변경을 거부한다', async () => {
        const copy = await useSharedExit();
        await edit(copy, 'outcomes.yaml', (text) => text.replace('end: E_LEFT', 'end: E_UNKNOWN'));
        await expect(compileScenario(join(copy, 'manifest.yaml'))).rejects.toMatchObject({ diagnostic: {
            code: 'SCENARIO_V2', location: { file: join(copy, 'scenes', 'sing-loop.yaml') },
            related: { file: join(copy, 'outcomes.yaml'), line: 3 },
            context: { sceneId: 'sing_loop', actionId: 'leave', references: [
                { kind: 'action', name: 'leave' }, { kind: 'outcomes', name: 'common_exit' },
            ] },
        } });
        await edit(copy, 'actions.yaml', (text) => text.replace('  outcomes:', '  effects: []\n  outcomes:'));
        await expect(compileScenario(join(copy, 'manifest.yaml'))).rejects.toMatchObject({ diagnostic: { code: 'OUTCOME_REFERENCE' } });
    });

    it('공통 결과 묶음과 인라인 결과를 선언 순서대로 펼치고 선택 중복을 그대로 거부한다', async () => {
        const copy = await useSharedExit();
        const manifest = join(copy, 'manifest.yaml');
        await writeFile(join(copy, 'outcomes.yaml'), 'common_exit:\n  - use: regular_exit\nregular_exit:\n  - text: "일반 종료"\n    when: [regular]\n    end: E_LEFT\n');
        await edit(copy, 'actions.yaml', (text) => text.replace('outcomes: common_exit',
            'outcomes:\n    - use: common_exit\n    - text: "추가 이용 종료"\n      when: [service]\n      end: E_LEFT'));
        const compiled = await compileScenario(manifest, { impact: { kind: 'outcomes', name: 'regular_exit' } });
        const leave = compiled.scenario.scenes[2].actions[0];
        expect(leave.outcomes.map(({ resultText }) => resultText)).toEqual(['일반 종료', '추가 이용 종료']);
        const initial = compiled.scenario.initialState;
        expect(selectOutcome({ ...initial, player: { ...initial.player, service: false } }, leave.outcomes).resultText).toBe('일반 종료');
        expect(selectOutcome({ ...initial, player: { ...initial.player, service: true } }, leave.outcomes).resultText).toBe('추가 이용 종료');
        expect(compiled.impact).toMatchObject({ counts: { definitions: 2, placements: 2, maxDepth: 3 }, placements: [
            { sceneId: 'sing_loop', actionId: 'leave', useCount: 1, maxDepth: 3 },
            { sceneId: 'north', actionId: 'leave', useCount: 1, maxDepth: 3 },
        ] });

        await edit(copy, 'actions.yaml', (text) => text.replace('when: [service]', 'when: []'));
        const duplicate = (await compileScenario(manifest)).scenario.scenes[2].actions[0].outcomes;
        expect(() => selectOutcome({ ...initial, player: { ...initial.player, service: false } }, duplicate)).toThrow('잘못된 진행입니다.');
        await edit(copy, 'outcomes.yaml', (text) => text.replace(/regular_exit:\n[\s\S]*/, 'regular_exit:\n  - use: common_exit\n'));
        await expect(compileScenario(manifest)).rejects.toMatchObject({ diagnostic: { code: 'OUTCOME_CYCLE' } });
    });
});

describe('공통 행동 배치와 참조 추적', () => {
    it('배치의 when을 추가하고 replaceWhen으로 명시적으로 전체 조건을 교체한다', async () => {
        const copy = await copySources();
        const manifest = join(copy, 'manifest.yaml');
        await edit(copy, 'actions.yaml', (text) => text.replace('  duration:', '  when: [service]\n  duration:'));
        const placement = (text: string, when: string) => text.replace('  - use: leave', `  - use: leave\n    ${when}`);
        await edit(copy, 'scenes/north.yaml', (text) => placement(text, 'when: [heard_alarm]'));
        const first = await compileScenario(manifest);
        const north = first.scenario.scenes[2].actions[0];
        const shared = first.scenario.scenes[1].actions.find(({ id }) => id === 'leave')!;
        expect(north.when).toEqual([...shared.when, { path: 'player.knowsAlarm', op: 'EQ', value: true }]);
        expect(north.outcomes).toEqual(shared.outcomes);
        const play = createInitialPlayDataV2(first.scenario, 1, 1);
        play.currentStageId = 'north';
        play.scenarioState.player.service = true;
        play.scenarioState.player.knowsAlarm = false;
        expect(buildPlayViewV2(play, first.scenario).actions[0].available).toBe(false);
        play.scenarioState.player.knowsAlarm = true;
        expect(buildPlayViewV2(play, first.scenario).actions[0].available).toBe(true);

        await edit(copy, 'scenes/north.yaml', (text) => text.replace(/when: \[heard_alarm\](?=\r?\n    text:)/, 'replaceWhen: []'));
        const second = await compileScenario(manifest);
        expect(second.scenario.scenes[2].actions[0].when).toEqual([]);
        expect(second.scenario.scenes[1].actions.find(({ id }) => id === 'leave')!.when).toEqual(shared.when);
        await edit(copy, 'scenes/north.yaml', (text) => text.replace('    replaceWhen: []', '    replaceWhen: []\n    when: [service]'));
        await expect(compileScenario(manifest)).rejects.toMatchObject({ diagnostic: { code: 'ACTION_WHEN' } });
    });

    it('간접 정의를 포함하되 교체된 조건은 실제 배치 영향에서 제외한다', async () => {
        const copy = await copySources();
        const manifest = join(copy, 'manifest.yaml');
        await edit(copy, 'conditions.yaml', (text) => `${text}\nexit_permission: { path: player.playedSong, op: EQ, value: true }\ncan_leave: exit_permission\nunused_alias: can_leave\n`);
        await edit(copy, 'actions.yaml', (text) => text.replace('  duration:', '  when: [can_leave, can_leave]\n  duration:'));
        await edit(copy, 'scenes/north.yaml', (text) => text.replace('  - use: leave', '  - use: leave\n    replaceWhen: [heard_alarm]'));
        const compiled = await compileScenario(manifest, { impact: { kind: 'condition', name: 'exit_permission' } });
        const conditionsFile = join(copy, 'conditions.yaml');
        const aliasLine = (await readFile(conditionsFile, 'utf8')).split(/\r?\n/).findIndex((line) => line.startsWith('can_leave:')) + 1;
        expect(compiled.impact).toMatchObject({
            definitions: expect.arrayContaining([{ kind: 'condition', name: 'can_leave', depth: 1, location: { file: conditionsFile, line: aliasLine, col: 12 }, useCount: 1 },
                { kind: 'condition', name: 'unused_alias', depth: 2, location: expect.any(Object), useCount: 1 },
                { kind: 'action', name: 'leave', depth: 2, location: expect.any(Object), useCount: 2 }]),
            placements: [{ sceneId: 'sing_loop', actionId: 'leave', location: { file: join(copy, 'scenes/sing-loop.yaml') },
                useCount: 2, minDepth: 3, maxDepth: 3 }],
            counts: { placements: 1, directPlacementUses: 0, indirectPlacementUses: 2 },
        });
        const action = await compileScenario(manifest, { impact: { kind: 'action', name: 'leave' } });
        expect(action.impact?.placements.map(({ sceneId }) => sceneId)).toEqual(['sing_loop', 'north']);
        await expect(compileScenario(manifest, { impact: { kind: 'condition', name: 'missing' } }))
            .rejects.toMatchObject({ diagnostic: { code: 'REFERENCE_TARGET' } });
    });
});

describe('정적 진단과 실제 경로 검증', () => {
    it('문단 누락의 모델 입력과 실제 재현 경로를 각각 보고한다', async () => {
        const copy = await copySources();
        await edit(copy, 'scenes/north.yaml', (text) => text.replace('  - text: "북쪽 계단문 앞에 선다."\n', ''));
        const compiled = await compileScenario(join(copy, 'manifest.yaml'));
        expect(compiled.diagnostics).toContainEqual(expect.objectContaining({
            code: 'FRAGMENT_GAP', status: 'potential', message: expect.stringContaining('player.knowsAlarm=false'),
        }));
        expect(() => exploreScenario(compiled)).toThrow(/counter\/regular_session → sing_loop\/song_until/);
        expect(() => exploreScenario(compiled)).toThrow(/north\.yaml:1:1 \[PLAY_PATH\]/);
        const output = join(copy, 'failed.json');
        await expect(runCompilerCli([join(copy, 'manifest.yaml'), output, '--strict'])).rejects.toMatchObject({ diagnostic: {
            code: 'PLAY_PATH', status: 'confirmed', message: expect.stringContaining('counter/regular_session → sing_loop/song_until'),
        } });
        await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('동적 목표의 누락과 중복을 입력 조합과 함께 보고한다', async () => {
        const copy = await copySources();
        await edit(copy, 'scenes/sing-loop.yaml', (text) => text.replace('minute: 30, when: [regular]', 'minute: 30, when: [service]'));
        const compiled = await compileScenario(join(copy, 'manifest.yaml'));

        expect(compiled.diagnostics).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: 'DURATION_GAP', message: expect.stringContaining('player.service=false') }),
            expect.objectContaining({ code: 'DURATION_OVERLAP', message: expect.stringContaining('player.service=true') }),
        ]));
        expect(() => exploreScenario(compiled)).toThrow(/일치하는 목표 시각 규칙 0개/);
    });

    it('같은 상태에 대한 공통·개별 효과의 겹침과 두 원본 위치를 보고한다', async () => {
        const copy = await copySources();
        await edit(copy, 'scenes/sing-loop.yaml', (text) => text.replace('      - when: [no_alarm]',
            '      - when: [no_alarm]\n        effects:\n          - { type: SET, path: player.playedSong, value: false }'));
        const compiled = await compileScenario(join(copy, 'manifest.yaml'));
        const issue = compiled.diagnostics.find(({ code }) => code === 'EFFECT_WRITE');

        expect(issue?.message).toContain('player.playedSong');
        expect(issue?.related?.file).toBe(join(copy, 'scenes', 'sing-loop.yaml'));
        expect(issue?.related?.line).toBeLessThan(issue!.location.line);
        const initial = createInitialPlayDataV2(compiled.scenario, 1, 1);
        const regular = executeActionV2(initial, compiled.scenario, 'regular_session').playData;
        expect(executeActionV2(regular, compiled.scenario, 'song_until').playData.scenarioState.player.playedSong).toBe(false);
    });

    it('수치 조건은 모델에서 경로 확인 대상으로 보고하고 실제 예제 경로를 실행한다', async () => {
        const copy = await copySources();
        await edit(copy, 'scenes/sing-loop.yaml', (text) => text.replace('minute: 30, when: [regular]',
            'minute: 30, when: [regular, { path: player.minute, op: GTE, value: 27.5 }]'));
        const compiled = await compileScenario(join(copy, 'manifest.yaml'));

        expect(compiled.diagnostics.map(({ code }) => code)).toEqual(['PATH_CHECK_REQUIRED']);
        expect(compiled.diagnostics[0].status).toBe('unverified');
        expect(exploreScenario(compiled).truncated).toBe(false);
    });

    it('엄격 모드에서 도달하지 않는 playedSong=false 진단을 남기고 빌드를 통과시킨다', async () => {
        const copy = await copySources();
        await edit(copy, 'conditions.yaml', (text) => `${text}played_song: { path: player.playedSong, op: EQ, value: true }\n`);
        await edit(copy, 'scenes/north.yaml', (text) => text.replace('  - text: "북쪽 계단문 앞에 선다."',
            '  - text: "북쪽 계단문 앞에 선다."\n    when: [played_song]'));
        const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const output = join(copy, 'pass.json');

        await runCompilerCli([join(copy, 'manifest.yaml'), output, '--strict', '--max-states', '32', '--max-depth', '8']);

        expect(warnings).toHaveBeenCalledWith(expect.stringContaining('[FRAGMENT_GAP] [potential]'));
        expect(await readFile(output, 'utf8')).toContain('absence_authoring_pilot');
    });

    it('한도에서 멈춘 엄격 모드 탐색은 확정 오류가 아닌 미검증으로 실패한다', async () => {
        const copy = await copySources();
        await edit(copy, 'scenes/north.yaml', (text) => text.replace('  - text: "북쪽 계단문 앞에 선다."\n', ''));
        const output = join(copy, 'incomplete.json');
        const report = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        await expect(runCompilerCli([join(copy, 'manifest.yaml'), output, '--strict', '--max-states', '3', '--max-depth', '0', '--coverage-details']))
            .rejects.toMatchObject({ diagnostic: { code: 'EXPLORATION_INCOMPLETE', status: 'unverified' } });
        expect(report).toHaveBeenCalledWith(expect.stringContaining('"coverage":{"scenes":{"checked":["counter"],"total":3}'));
        expect(warnings).toHaveBeenCalledWith(expect.stringContaining('[FRAGMENT_GAP] [potential]'));
        await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
    });
});
