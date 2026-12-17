import { Test, TestingModule } from '@nestjs/testing';
import { PlaysService } from './plays.service.js';

import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../redis/redis.service.js';


import { describe, beforeEach, expect, test, vi } from 'vitest';


import { createInitialPlayData } from './initial-play-data.js';
import { scenarioRegistry } from './scenario-registry-v2.js';


describe('PlaysService', () => {
    let service: PlaysService;

    const redisMock = {
      deletePendingPlayResult: vi.fn(),
      scanPendingPlayIds : vi.fn(),
      getPendingPlayResult : vi.fn(),
    };

    const databaseMock = {
      savePlayResult: vi.fn(),

    };

    beforeEach(async () => {
      vi.clearAllMocks();
      const module: TestingModule = await Test.createTestingModule({
        providers: [ 
          PlaysService,
              {
                provide: DatabaseService,
                useValue: databaseMock,
              },
              {
                  provide: RedisService,
                  useValue: redisMock,
              },
        ],
      }).compile();

      service = module.get<PlaysService>(PlaysService);
    });

  test('pending 결과를 MySQL에 저장하면 pending을 삭제한다', async () => {
    const playId = 'test-recovery-1';

    const pendingData = {
      ...createInitialPlayData('blackout_test_01', 4, 0),
      state: 'CLEARED' as const,
    };

    // 1. Redis에서 복구 대상 1건 반환
    redisMock.scanPendingPlayIds.mockResolvedValueOnce([playId]);

    // 2. 해당 플레이의 종료 데이터 반환
    redisMock.getPendingPlayResult.mockResolvedValueOnce(pendingData);

    // 3. MySQL 저장 성공 처리
    databaseMock.savePlayResult.mockResolvedValueOnce(undefined);

    // 4. 복구 메서드 실행
    await service.recoverPendingPlayResults();

    // 5. MySQL 저장 호출 검증
    expect(databaseMock.savePlayResult).toHaveBeenCalledWith(playId, pendingData);



    // 6. pending 삭제 호출 검증
    expect(redisMock.deletePendingPlayResult).toHaveBeenCalledWith(playId);

  });



  test('MySQL 저장 실패 시 pending을 삭제하지 않는다', async () => {
    const playId = 'test-recovery-fail';

    const pendingData = {
      ...createInitialPlayData('blackout_test_01', 4, 0),
      state: 'CLEARED' as const,
    };

    redisMock.scanPendingPlayIds.mockResolvedValueOnce([playId]);

    redisMock.getPendingPlayResult.mockResolvedValueOnce(pendingData);

    databaseMock.savePlayResult.mockRejectedValueOnce(
      new Error('DB 저장 실패'),
    );

    await service.recoverPendingPlayResults();

    expect(databaseMock.savePlayResult).toHaveBeenCalledOnce();
    expect(redisMock.deletePendingPlayResult).not.toHaveBeenCalled();

  });



  test('일부 복구에 실패해도 나머지 결과는 계속 처리한다', async () => {
    const playIds = ['play-A', 'play-B', 'play-C'];

    const pendingData = {
      ...createInitialPlayData('blackout_test_01', 4, 0),
      state: 'CLEARED' as const,
    };

    // 1. 복구 대상 3건 설정
    redisMock.scanPendingPlayIds.mockResolvedValueOnce(playIds);

    // 2. 각 playId에 대한 pending 데이터 반환
    redisMock.getPendingPlayResult
    .mockResolvedValueOnce(pendingData)
    .mockResolvedValueOnce(pendingData)
    .mockResolvedValueOnce(pendingData);

    // 3. MySQL 저장 결과 설정
    // A: 성공
    // B: 실패
    // C: 성공
    databaseMock.savePlayResult
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('DB 저장 실패'))
    .mockResolvedValueOnce(undefined);

    // 4. 복구 메서드 실행
    await service.recoverPendingPlayResults();

    // 5. MySQL 저장이 3번 시도됐는지 검증
    expect(databaseMock.savePlayResult).toHaveBeenCalledTimes(3);

    // 6. pending 삭제는 2번만 호출됐는지 검증
    expect(redisMock.deletePendingPlayResult).toHaveBeenCalledTimes(2);

    // 7. 삭제 대상이 A와 C인지 검증
    expect(redisMock.deletePendingPlayResult).toHaveBeenNthCalledWith(1, 'play-A');
    expect(redisMock.deletePendingPlayResult).toHaveBeenNthCalledWith(2, 'play-C');

  });




});





describe('PlaysService 내린 시나리오 버전 정리', () => {
    const redisMock = {
        scanPlayIdsV2: vi.fn(),
        getPlayV2: vi.fn(),
        updatePlayV2IfVersion: vi.fn(),
    };
    let service: PlaysService;

    beforeEach(async () => {
        vi.clearAllMocks();
        const module = await Test.createTestingModule({
            providers: [
                PlaysService,
                { provide: DatabaseService, useValue: {} },
                { provide: RedisService, useValue: redisMock },
            ],
        }).compile();
        service = module.get(PlaysService);
    });

    const play = (scenarioVersion: string, state = 'PLAYING') =>
        ({ scenarioId: 'absence_01', scenarioVersion, state, version: 4, userId: 7 });

    test('레지스트리에 없는 버전의 진행 중 플레이만 포기로 정리한다', async () => {
        const plays: Record<string, unknown> = {
            retired: play('0.7.0'),
            current: play(scenarioRegistry.absence_01.currentVersion),
            finished: play('0.7.0', 'CLEARED'),
            otherScenario: { ...play('0.0.1'), scenarioId: 'unregistered_01' },
            gone: null,
        };
        redisMock.scanPlayIdsV2.mockResolvedValue(Object.keys(plays));
        redisMock.getPlayV2.mockImplementation((id: string) => Promise.resolve(plays[id]));
        redisMock.updatePlayV2IfVersion.mockResolvedValue(true);

        await expect(service.retirePlaysOfRemovedVersionsV2()).resolves.toBe(1);

        expect(redisMock.updatePlayV2IfVersion).toHaveBeenCalledOnce();
        expect(redisMock.updatePlayV2IfVersion).toHaveBeenCalledWith('retired', 4, expect.objectContaining({
            state: 'GIVEN_UP', version: 5, scenarioVersion: '0.7.0',
        }));
    });

    test('종료 신호를 받으면 남은 플레이를 건너뛴다', async () => {
        const controller = new AbortController();
        controller.abort();
        redisMock.scanPlayIdsV2.mockResolvedValue(['retired']);

        await expect(service.retirePlaysOfRemovedVersionsV2(controller.signal)).resolves.toBe(0);
        expect(redisMock.getPlayV2).not.toHaveBeenCalled();
    });
});
