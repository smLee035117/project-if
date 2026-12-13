import type { PlayData } from './play-storage.js';

export type LegacyPendingPlayData = Pick<PlayData, 'userId' | 'scenarioId' | 'score' | 'state'>;
