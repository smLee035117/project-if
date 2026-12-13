import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DatabaseService } from '../database/database.service.js';
import type { RedisService } from '../redis/redis.service.js';
import { GuestCleanupService } from './guest-cleanup.service.js';

describe('GuestCleanupService', () => {
    const databaseMock = { deleteExpiredGuests: vi.fn() };
    const redisMock = { getPendingResultUserIds: vi.fn() };
    let service: GuestCleanupService;

    beforeEach(() => {
        vi.resetAllMocks();
        vi.useFakeTimers();
        databaseMock.deleteExpiredGuests.mockResolvedValue(0);
        redisMock.getPendingResultUserIds.mockResolvedValue([]);

        service = new GuestCleanupService(
            databaseMock as unknown as DatabaseService,
            redisMock as unknown as RedisService,
        );
    });

    afterEach(() => {
        service.onApplicationShutdown();
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it('시작할 때와 한 시간마다 실행하고 종료하면 멈춘다', async () => {
        vi.stubEnv('NODE_ENV', 'production');

        service.onApplicationBootstrap();
        await vi.advanceTimersByTimeAsync(0);
        expect(databaseMock.deleteExpiredGuests).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(databaseMock.deleteExpiredGuests).toHaveBeenCalledTimes(2);

        service.onApplicationShutdown();
        await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(databaseMock.deleteExpiredGuests).toHaveBeenCalledTimes(2);
    });

    it('테스트 환경에서는 자동으로 실행하지 않는다', async () => {
        vi.stubEnv('NODE_ENV', 'test');

        service.onApplicationBootstrap();
        await vi.advanceTimersByTimeAsync(60 * 60 * 1000);

        expect(redisMock.getPendingResultUserIds).not.toHaveBeenCalled();
    });

    it('남은 세션이 없을 때까지 묶음 단위로 삭제한다', async () => {
        redisMock.getPendingResultUserIds.mockResolvedValue([7]);
        databaseMock.deleteExpiredGuests
            .mockResolvedValueOnce(500)
            .mockResolvedValueOnce(12);

        await service.runOnce();

        expect(databaseMock.deleteExpiredGuests.mock.calls)
            .toEqual([[[7], 500], [[7], 500]]);
    });

    it('저장 대기 결과를 확인하지 못하면 아무것도 삭제하지 않는다', async () => {
        const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
        redisMock.getPendingResultUserIds.mockRejectedValue(new Error('Redis'));

        await service.runOnce();

        expect(databaseMock.deleteExpiredGuests).not.toHaveBeenCalled();
        expect(errorLog).toHaveBeenCalledOnce();
    });
});
