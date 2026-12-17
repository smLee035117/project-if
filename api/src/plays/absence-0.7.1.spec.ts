import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { executeActionV2 } from './action-engine-v2.js';
import { buildPlayViewV2 } from './play-view-builder-v2.js';
import type { PlayDataV2 } from './types/play-v2.js';

const raw: unknown = JSON.parse(readFileSync(resolve(process.cwd(), '..', 'data', 'versions', 'absence_01', '0.7.1.json'), 'utf8'));
validateScenarioV2(raw);
const scenario = raw;
const view = (p: PlayDataV2) => buildPlayViewV2(p, scenario);
const choices = (p: PlayDataV2) => view(p).actions.filter(a => a.available).map(a => a.text);

/** Picks each action by the start of its visible text, as a player would. */
function walk(texts: string[], p = createInitialPlayDataV2(scenario, 1, 1)) {
  for (const text of texts) {
    const matches = view(p).actions.filter(a => a.available && a.text.startsWith(text));
    expect(matches, `${p.currentStageId}: ${text}`).toHaveLength(1);
    p = executeActionV2(p, scenario, matches[0]!.id).playData;
  }
  return p;
}

const toLateHall = [
  '계단으로 올라간다', '무슨 이야기인지', '직원에게 PC방 쪽', '서비스를 받는다', '내가 먼저 노래를',
  '화장실에 다녀온 뒤 음료', '조금 자세히 들어본다', '화장실은 미루고', '지수에게 이 소식을', '잘 모르겠다며',
  '복도로 나가', '우리 방의 남은', '연락처를 남기고', '남쪽 계단으로 향한다', '계단을 내려가 건물 밖으로',
  '노래방으로 돌아간다',
];
const ask = '직원에게 계단 상황을 알리고 객실에 들어가도 되는지 묻는다.';
const skip = '직원에게 묻지 않고 객실로 향한다.';
const own = '이용하던 9번 방으로 돌아가 문을 닫는다.';
const near = '가까운 7번 방으로 간다.';

describe('부재중 0.7.1 노래방 카운터 대피', () => {
  it('직원에게 물을지 먼저 정한 뒤 들어갈 객실을 고른다', () => {
    const p = walk(toLateHall);
    expect(p.currentStageId).toBe('late_hall');
    expect(choices(p)).toEqual([ask, skip]);
    expect(choices(walk([ask], p))).toEqual([own, near]);
    expect(choices(walk([skip], p))).toEqual([own, near]);
  });

  it('신고를 옆에서 들은 지수는 방 번호를 되묻지 않는다', () => {
    const p = walk([...toLateHall, ask, own, '119에 객실 위치']);
    expect(p.currentStageId).toBe('wait9');
    expect(view(p).sceneDescription).not.toContain('우리 방 번호도 말했지?');
    expect(view(p).sceneDescription).toContain('“방 번호 말했으니까 이리로 오겠지?”');

    const ended = walk(['119에 다시 전화해', '현재 위치에서 구조를', '안에 있는 인원과'], p);
    expect(view(ended)).toMatchObject({ state: 'CLEARED' });
    expect(ended.storyTimeMinutes).toBe(43.75);
  });
});
