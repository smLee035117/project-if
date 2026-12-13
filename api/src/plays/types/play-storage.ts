export type PlayState = 'PLAYING' | 'FAILED' | 'CLEARED' | 'GIVEN_UP';

export interface PlayData {
    userId: number;
    userType: number;
    score: number;
    state: PlayState;
    currentStep: number;
    scenarioId: string;
}
