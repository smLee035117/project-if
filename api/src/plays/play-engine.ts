import type { ChoiceGrade } from './types/play.js';
import type { PlayData } from './types/play-storage.js';

// 선택 결과에 따른 점수 및 진행 상태 변경
export function changeScore(
  data: PlayData,
  scoreVal: ChoiceGrade,
  totalSteps: number,
): void {
  switch (scoreVal) {
    case 'BAD':
      data.score -= 5;
      break;

    case 'WORST':
      data.score -= 25;
      break;

    default:
      break;
  }

  // 즉사 또는 점수 소진
  if (scoreVal === 'INSTANT_DEATH' || data.score <= 0) {
    data.state = 'FAILED';
    return;
  }

  // 마지막 단계 완료
  if (data.currentStep === totalSteps - 1) {
    data.state = 'CLEARED';
    return;
  }

  data.currentStep += 1;
}
