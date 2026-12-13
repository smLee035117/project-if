import type { PlayData } from './types/play-storage.js';

export function createInitialPlayData(
    scenarioId: string,
    userId: number,
    userType: number,
): PlayData {
    return {
        userId,
        userType,
        score: 100,
        state: 'PLAYING',
        currentStep: 0,
        scenarioId,
    };
}
