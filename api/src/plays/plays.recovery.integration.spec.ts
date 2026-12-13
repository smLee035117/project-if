
import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { createClient } from 'redis';
import { createConnection, type Connection } from 'mysql2/promise';
import { beforeAll, afterAll, test, expect, vi } from 'vitest';

import { PlaysService } from './plays.service.js';
import { RedisService } from '../redis/redis.service.js';
import { DatabaseService } from '../database/database.service.js';
import type { PlayData } from './types/play-storage.js';

import type { RowDataPacket } from 'mysql2';

describe('Plays Recovery Integration', () => {
  let moduleRef: TestingModule;
  let playsService: PlaysService;
  let redisService: RedisService;
  let databaseService: DatabaseService;

  let verifyConnection: Connection;
  let cleanupClient: ReturnType<typeof createClient>;

  const playId = `test-recovery-${randomUUID()}`;
  let userId: number | null = null;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          envFilePath: '../.env',
        }),
      ],
      providers: [
        PlaysService,
        RedisService,
        DatabaseService,
      ],
    }).compile();

    await moduleRef.init();

    playsService = moduleRef.get(PlaysService);
    redisService = moduleRef.get(RedisService);
    databaseService = moduleRef.get(DatabaseService);

    cleanupClient = createClient({
      url: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    });

    await cleanupClient.connect();

    verifyConnection = await createConnection({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
    });
  });

  afterAll(async () => {
    await cleanupClient.del(`pending:play-result:${playId}`);

    // 테스트용 MySQL 결과 정리
    await verifyConnection.execute(
      'DELETE FROM user_play_log WHERE play_id = ?',
      [playId],
    );

    // 테스트용 사용자 정리
    if (userId !== null) {
      await verifyConnection.execute(
        'DELETE FROM users WHERE user_no = ?',
        [userId],
      );
    }

    await verifyConnection.end();
    await cleanupClient.close();
    await moduleRef.close();
  });

  test('기존 V1 pending은 저장 실패 시 유지하고 재시도와 재처리 시 한 번만 저장한다', async () => {
    userId = await databaseService.createGuestUser();

    const completedData: PlayData = {
      userId,
      userType: 0,
      score: 100,
      state: 'CLEARED',
      currentStep: 2,
      scenarioId: 'blackout_test_01',
    };
    const pendingKey = `pending:play-result:${playId}`;
    const serialized = JSON.stringify(completedData);
    await cleanupClient.set(pendingKey, serialized);
    expect(await cleanupClient.ttl(pendingKey)).toBe(-1);
    expect(await redisService.scanPendingPlayIds()).toContain(playId);

    const scanSpy = vi.spyOn(redisService, 'scanPendingPlayIds').mockResolvedValue([playId]);
    const saveSpy = vi.spyOn(databaseService, 'savePlayResult')
      .mockRejectedValueOnce(new Error('의도적인 V1 결과 저장 실패'));
    try {
      const readResults = async () => {
        const [rows] = await verifyConnection.execute<RowDataPacket[]>(
          'SELECT user_no, scenario_id, score, result_state FROM user_play_log WHERE play_id = ?',
          [playId],
        );
        return rows;
      };

      await playsService.recoverPendingPlayResults();
      expect(await redisService.getPendingPlayResult(playId)).toEqual(completedData);
      expect(await readResults()).toHaveLength(0);

      await playsService.recoverPendingPlayResults();
      expect(await redisService.getPendingPlayResult(playId)).toBeNull();
      const storedRows = await readResults();
      expect(storedRows).toEqual([{
        user_no: userId,
        scenario_id: completedData.scenarioId,
        score: completedData.score,
        result_state: completedData.state,
      }]);

      // MySQL에 저장한 뒤 pending을 삭제하기 전에 중단된 경우를 재현합니다.
      await cleanupClient.set(pendingKey, serialized);
      await playsService.recoverPendingPlayResults();
      expect(await readResults()).toEqual(storedRows);
      expect(await redisService.getPendingPlayResult(playId)).toBeNull();
    } finally {
      saveSpy.mockRestore();
      scanSpy.mockRestore();
    }
  });



    


});
