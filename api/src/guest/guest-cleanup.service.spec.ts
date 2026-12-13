import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DatabaseService } from '../database/database.service.js';
import type { RedisService } from '../redis/redis.service.js';
import { GuestCleanupService } from './guest-cleanup.service.js';

describe('GuestCleanupService', () => {
    const databaseMock = { deleteExpiredGuestSessions: vi.fn() };
    const redisMock = { getPendingResultUserIds: vi.fn() };
    let service: GuestCleanupService;

    beforeEach(() => {
        vi.resetAllMocks();
        vi.useFakeTimers();
        databaseMock.deleteExpiredGuestSessions.mockResolvedValue(0);
        redisMock.getPendingResultUserIds.mockResolvedValue([]);

        service = new GuestCleanupService(
            databaseMock as unknown as DatabaseService,
            redisMock as unknown as RedisService,
        );
    });

    afterEach(async () => {
        await service.onModuleDestroy();
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it('시작할 때와 한 시간마다 실행하고 종료하면 멈춘다', async () => {
        vi.stubEnv('NODE_ENV', 'production');

        service.onApplicationBootstrap();
        await vi.advanceTimersByTimeAsync(0);
        expect(databaseMock.deleteExpiredGuestSessions).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(databaseMock.deleteExpiredGuestSessions).toHaveBeenCalledTimes(2);

        await service.onModuleDestroy();
        await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(databaseMock.deleteExpiredGuestSessions).toHaveBeenCalledTimes(2);
    });

    it('테스트 환경에서는 자동으로 실행하지 않는다', async () => {
        vi.stubEnv('NODE_ENV', 'test');

        service.onApplicationBootstrap();
        await vi.advanceTimersByTimeAsync(60 * 60 * 1000);

        expect(redisMock.getPendingResultUserIds).not.toHaveBeenCalled();
    });

    it('묶음마다 제외할 사용자를 다시 확인하며 남은 세션을 모두 삭제한다', async () => {
        redisMock.getPendingResultUserIds
            .mockResolvedValueOnce([7])
            .mockResolvedValueOnce([7, 8]);
        databaseMock.deleteExpiredGuestSessions
            .mockResolvedValueOnce(100)
            .mockResolvedValueOnce(12);

        await service.runOnce();

        expect(databaseMock.deleteExpiredGuestSessions.mock.calls)
            .toEqual([[[7], 100], [[7, 8], 100]]);
    });

    it('제외할 사용자를 확인하지 못하면 아무것도 삭제하지 않는다', async () => {
        const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
        redisMock.getPendingResultUserIds.mockRejectedValue(new Error('Redis'));

        await service.runOnce();

        expect(databaseMock.deleteExpiredGuestSessions).not.toHaveBeenCalled();
        expect(errorLog).toHaveBeenCalledOnce();
    });

    it('종료할 때 진행 중인 묶음을 기다리고 다음 묶음은 시작하지 않는다', async () => {
        let finishBatch!: (deleted: number) => void;
        databaseMock.deleteExpiredGuestSessions.mockReturnValue(
            new Promise<number>((resolve) => { finishBatch = resolve; }),
        );

        const cleanup = service.runOnce();
        await vi.advanceTimersByTimeAsync(0);

        let closed = false;
        const closing = service.onModuleDestroy().then(() => { closed = true; });
        await vi.advanceTimersByTimeAsync(0);
        expect(closed).toBe(false);

        finishBatch(100);
        await Promise.all([cleanup, closing]);

        expect(databaseMock.deleteExpiredGuestSessions).toHaveBeenCalledOnce();

        await service.runOnce();
        expect(databaseMock.deleteExpiredGuestSessions).toHaveBeenCalledOnce();
    });
});
