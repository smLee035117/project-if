import { afterEach, expect, test, vi } from 'vitest';

import { PlayRecoveryBootstrapService } from
  './play-recovery-bootstrap.service.js';

import { PlaysService } from './plays.service.js';

import { Test } from '@nestjs/testing';
import { PlaysModule } from './plays.module.js';
import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../redis/redis.service.js';
import { GuestCleanupService } from '../guest/guest-cleanup.service.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('개발 환경에서 복구 메서드를 한 번 실행한다', async () => {
  // 1. 환경변수를 development로 변경
    vi.stubEnv('NODE_ENV', 'development');
  // 2. recoverPendingPlayResults Mock 생성
    const playsMock = {
        recoverPendingPlayResults: vi.fn().mockResolvedValue(undefined),
        recoverPendingPlayResultsV2: vi.fn().mockResolvedValue(undefined),
    };

  // 3. PlayRecoveryBootstrapService 인스턴스 생성
    const bootstrapService = new PlayRecoveryBootstrapService(
        playsMock as unknown as PlaysService,
    );

  // 4. onApplicationBootstrap() 호출
    await bootstrapService.onApplicationBootstrap();

  // 5. 복구 메서드가 정확히 한 번 호출됐는지 검증
  expect(playsMock.recoverPendingPlayResults).toHaveBeenCalledOnce();
  expect(playsMock.recoverPendingPlayResultsV2).toHaveBeenCalledOnce();
});

test('테스트 환경에서 자동 복구를 실행하지 않는다', async () => {
  // 1. 환경변수를 test로 변경
    vi.stubEnv('NODE_ENV', 'test');
  // 2. recoverPendingPlayResults Mock 생성
    const playsMock = {
        recoverPendingPlayResults: vi.fn().mockResolvedValue(undefined),
        recoverPendingPlayResultsV2: vi.fn().mockResolvedValue(undefined),
    };

  // 3. PlayRecoveryBootstrapService 인스턴스 생성
    const bootstrapService = new PlayRecoveryBootstrapService(
        playsMock as unknown as PlaysService,
    );

  // 4. onApplicationBootstrap() 호출
    await bootstrapService.onApplicationBootstrap();

  // 5. 복구 메서드가 호출되지 않았는지 검증
  expect(playsMock.recoverPendingPlayResults).not.toHaveBeenCalled();
  expect(playsMock.recoverPendingPlayResultsV2).not.toHaveBeenCalled();

});


test('복구 실패 시에도 서버 초기화를 중단하지 않는다', async () => {
  // 1. NODE_ENV를 development로 설정
    vi.stubEnv('NODE_ENV', 'development');
  // 2. 복구 메서드가 Error를 발생시키도록 Mock 설정
    const playsMock = {
        recoverPendingPlayResults: vi.fn().mockRejectedValue(
            new Error('Redis SCAN 실패'),
        ),
        recoverPendingPlayResultsV2: vi.fn().mockRejectedValue( new Error('Redis SCAN 실패'),),
    };

  // 3. PlayRecoveryBootstrapService 인스턴스 생성
    const bootstrapService = new PlayRecoveryBootstrapService(
        playsMock as unknown as PlaysService,
    );

  // 4. onApplicationBootstrap() 실행
   await expect(
        bootstrapService.onApplicationBootstrap(),
    ).resolves.toBeUndefined();


  // 5. 예외 없이 완료됐는지 검증
    expect(playsMock.recoverPendingPlayResults).toHaveBeenCalledOnce();
    expect(playsMock.recoverPendingPlayResultsV2).toHaveBeenCalledOnce();

});



test('NestJS 모듈 초기화 시 자동 복구를 한 번 실행한다', async () => {
    // 1. 개발 환경 설정
	   vi.stubEnv('NODE_ENV', 'development');

    // 2. PlaysService Mock 생성
    const playsMock = {
        recoverPendingPlayResults: vi.fn().mockResolvedValue(undefined),
        recoverPendingPlayResultsV2: vi.fn().mockResolvedValue(undefined),
    };

    // 3. NestJS 테스트 모듈 구성
    const moduleRef = await Test.createTestingModule({
        imports: [PlaysModule],
    })
        .overrideProvider(PlaysService)
        .useValue(playsMock)
        .overrideProvider(DatabaseService)
        .useValue({ deleteExpiredGuestSessions: vi.fn().mockResolvedValue(0) })
        .overrideProvider(RedisService)
        .useValue({ getPendingResultUserIds: vi.fn().mockResolvedValue([]) })
        .compile();

    try {
        // 4. NestJS 모듈 초기화
        await moduleRef.init();


        // 5. 복구 메서드가 정확히 한 번 호출됐는지 검증
        expect(playsMock.recoverPendingPlayResults).toHaveBeenCalledOnce();
        expect(playsMock.recoverPendingPlayResultsV2).toHaveBeenCalledOnce();


    } finally {
        // 6. 테스트 모듈 종료
        await moduleRef.close();
    }
});


test('서버 실행 중 60초마다 V1과 V2 복구를 재시도한다', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.useFakeTimers();

    const playsMock = {
        recoverPendingPlayResults:
            vi.fn().mockResolvedValue(undefined),

        recoverPendingPlayResultsV2:
            vi.fn().mockResolvedValue(undefined),
    };

    const bootstrapService =
        new PlayRecoveryBootstrapService(
            playsMock as unknown as PlaysService,
        );

    try {
        // 서버 시작 시 최초 실행
        await bootstrapService.onApplicationBootstrap();

        expect(
            playsMock.recoverPendingPlayResults,
        ).toHaveBeenCalledOnce();

        expect(
            playsMock.recoverPendingPlayResultsV2,
        ).toHaveBeenCalledOnce();

        // 60초 경과
        await vi.advanceTimersByTimeAsync(60_000);

        expect(
            playsMock.recoverPendingPlayResults,
        ).toHaveBeenCalledTimes(2);

        expect(
            playsMock.recoverPendingPlayResultsV2,
        ).toHaveBeenCalledTimes(2);

        // 다시 60초 경과
        await vi.advanceTimersByTimeAsync(60_000);

        expect(
            playsMock.recoverPendingPlayResults,
        ).toHaveBeenCalledTimes(3);

        expect(
            playsMock.recoverPendingPlayResultsV2,
        ).toHaveBeenCalledTimes(3);
    } finally {
        await bootstrapService.onModuleDestroy();
        vi.useRealTimers();
    }
});

test('최초 복구 중에 종료하면 복구를 기다리고 이후 작업을 시작하지 않는다', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.useFakeTimers();

    let finishRecovery!: () => void;
    const playsMock = {
        recoverPendingPlayResults: vi.fn((_signal: AbortSignal) =>
            new Promise<void>((resolve) => { finishRecovery = resolve; })),
        recoverPendingPlayResultsV2: vi.fn().mockResolvedValue(undefined),
    };
    const bootstrapService = new PlayRecoveryBootstrapService(
        playsMock as unknown as PlaysService,
    );

    try {
        const starting = bootstrapService.onApplicationBootstrap();

        let closed = false;
        const closing = bootstrapService.onModuleDestroy()
            .then(() => { closed = true; });
        await vi.advanceTimersByTimeAsync(0);

        expect(closed).toBe(false);
        expect(playsMock.recoverPendingPlayResults.mock.calls[0][0].aborted)
            .toBe(true);

        finishRecovery();
        await Promise.all([starting, closing]);
        await vi.advanceTimersByTimeAsync(120_000);

        expect(playsMock.recoverPendingPlayResults).toHaveBeenCalledOnce();
        expect(playsMock.recoverPendingPlayResultsV2).not.toHaveBeenCalled();
    } finally {
        vi.useRealTimers();
    }
});

test('Nest 종료는 진행 중인 두 작업이 끝난 뒤 DB와 Redis를 닫는다', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    function deferred<T>() {
        let resolve!: (value: T) => void;
        const promise = new Promise<T>((finish) => { resolve = finish; });
        return { promise, resolve };
    }
    const cleanupStarted = deferred<void>();
    const cleanupFinished = deferred<number>();
    const recoveryStarted = deferred<void>();
    const recoveryFinished = deferred<void>();
    const databaseShutdown = vi.fn();
    const redisShutdown = vi.fn();
    const moduleRef = await Test.createTestingModule({ imports: [PlaysModule] })
        .overrideProvider(PlaysService)
        .useValue({
            recoverPendingPlayResults: vi.fn(() => {
                recoveryStarted.resolve();
                return recoveryFinished.promise;
            }),
            recoverPendingPlayResultsV2: vi.fn(),
        })
        .overrideProvider(DatabaseService)
        .useValue({
            deleteExpiredGuestSessions: vi.fn(() => {
                cleanupStarted.resolve();
                return cleanupFinished.promise;
            }),
            onApplicationShutdown: databaseShutdown,
        })
        .overrideProvider(RedisService)
        .useValue({
            getPendingResultUserIds: vi.fn().mockResolvedValue([]),
            onApplicationShutdown: redisShutdown,
        })
        .compile();
    await moduleRef.init();

    vi.stubEnv('NODE_ENV', 'development');
    const recovery = moduleRef.get(PlayRecoveryBootstrapService).onApplicationBootstrap();
    const cleanup = moduleRef.get(GuestCleanupService).runOnce();
    await Promise.all([recoveryStarted.promise, cleanupStarted.promise]);

    const closing = moduleRef.close();
    try {
        cleanupFinished.resolve(0);
        await cleanup;
        expect(databaseShutdown).not.toHaveBeenCalled();
        expect(redisShutdown).not.toHaveBeenCalled();
    } finally {
        recoveryFinished.resolve();
        await Promise.all([closing, recovery]);
    }

    expect(databaseShutdown).toHaveBeenCalledOnce();
    expect(redisShutdown).toHaveBeenCalledOnce();
});
