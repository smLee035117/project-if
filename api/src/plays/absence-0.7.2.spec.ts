import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { executeActionV2 } from './action-engine-v2.js';
import { buildPlayViewV2 } from './play-view-builder-v2.js';

const raw: unknown = JSON.parse(readFileSync(resolve(process.cwd(), '..', 'data', 'versions', 'absence_01', '0.7.2.json'), 'utf8'));
validateScenarioV2(raw);
const scenario = raw;

describe('부재중 0.7.2 객실 문 두드림', () => {
  it('직원이 아직 모른다고 말한 뒤에는 경보 이유를 되묻지 않는다', () => {
    let p = createInitialPlayDataV2(scenario, 1, 1);
    const view = () => buildPlayViewV2(p, scenario);
    const choices = () => view().actions.filter((a) => a.available);
    for (const text of ['계단으로 올라간다', '지수와 노래방으로', '서비스를 받는다', '지수가 먼저', '지수와 계속', '잠시 기다려']) {
      const matches = choices().filter((a) => a.text.startsWith(text));
      expect(matches, `${p.currentStageId}: ${text}`).toHaveLength(1);
      p = executeActionV2(p, scenario, matches[0]!.id).playData;
    }

    expect(p.currentStageId).toBe('staff_knock');
    expect(view().sceneDescription).toContain('확인해 봐야 할 것 같아서요');
    expect(choices().map((a) => a.text)).toEqual([
      '지수에게 일단 나가자고 말한다.',
      '복도로 나가 직접 상황을 확인한다.',
      '일단 방에서 조금 더 상황을 지켜본다.',
    ]);
  });
});
