import { randomUUID, randomBytes } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { beforeAll, afterAll, describe, test, expect } from 'vitest';

import { DatabaseService } from './database.service.js';

import type { PlayData } from '../plays/types/play-storage.js';

import { createConnection, type Connection } from 'mysql2/promise';
import type { RowDataPacket } from 'mysql2';

interface PlayResultRow extends RowDataPacket {
  user_no: number;
  scenario_id: string;
  score: number;
  result_state: string;
}


interface CountRow extends RowDataPacket {
  cnt: number;
}
interface GuestSessionExpiryRow extends RowDataPacket {
    user_no: number;
    remaining_seconds: number;
}


let moduleRef: TestingModule;
let service: DatabaseService;
let verifyConnection: Connection;

beforeAll(async () => {
  moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        envFilePath: '../.env',
      }),
    ],
    providers: [DatabaseService],
  }).compile();

  service = moduleRef.get(DatabaseService);
  await moduleRef.init();

  verifyConnection = await createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });
});

afterAll(async () => {
    try {
        await verifyConnection?.end();
    } finally {
        await moduleRef?.close();
    }
});

describe('V1 결과 저장', () => {
    let playTestUserId: number;

    beforeAll(async () => {
        playTestUserId = await service.createGuestUser();
    });

    afterAll(async () => {
        if (verifyConnection && playTestUserId !== undefined) {
            await verifyConnection.execute(
                'DELETE FROM user_play_log WHERE user_no = ?',
                [playTestUserId],
            );

            await verifyConnection.execute(
                'DELETE FROM users WHERE user_no = ?',
                [playTestUserId],
            );
        }
    });

    test('종료된 플레이 결과를 MySQL에 저장한다', async () => {
        const playId = `test-result-${randomUUID()}`;

        const playData: PlayData = {
            userId: playTestUserId,
            userType: 0,
            score: 85,
            state: 'CLEARED',
            currentStep: 1,
            scenarioId: 'blackout_test_01',
        };


        try {

            await expect(service.savePlayResult(playId,playData)).resolves.toBeUndefined();
                const [rows] = await verifyConnection.execute<PlayResultRow[]>(
                `SELECT user_no, scenario_id, score, result_state
                FROM user_play_log
                WHERE play_id = ?`,
                [playId],
            );

            // expect() 검증
            expect(rows.length).toBe(1);
            expect(rows[0].user_no).toBe(playData.userId);
            expect(rows[0].scenario_id).toBe(playData.scenarioId);
            expect(rows[0].score).toBe(playData.score);
            expect(rows[0].result_state).toBe(playData.state);

            } finally {
                // 테스트 데이터 삭제
                await verifyConnection.execute(
                    'DELETE FROM user_play_log WHERE play_id = ?',
                    [playId],
            );
        }



    });


    test('진행 중인 플레이 결과는 저장하지 않는다', async () => {
        const playId = `test-playing-${randomUUID()}`;

        const playData: PlayData = {
            userId: playTestUserId,
            userType: 0,
            score: 85,
            state: 'PLAYING',
            currentStep: 1,
            scenarioId: 'blackout_test_01',
        };

        // 1. savePlayResult()에서 예외가 발생하는지 검증
        await expect(
                service.savePlayResult(playId, playData)
        ).rejects.toThrow('진행 중인 플레이는 저장할 수 없습니다.');

        // 2. SELECT로 실제 저장된 데이터가 없는지 검증

       // 2. 실제 MySQL에도 저장되지 않았는지 확인
        const [rows] = await verifyConnection.execute<PlayResultRow[]>(
        `SELECT user_no, scenario_id, score, result_state
        FROM user_play_log
        WHERE play_id = ?`,
        [playId],
        );

        expect(rows.length).toBe(0);
    });



    test('동일한 playId와 동일한 결과를 재저장하면 성공하고, DB에는 1건만 유지된다', async () => {
        const playId = `test-duplicate-${randomUUID()}`;

        const playData: PlayData = {
          userId: playTestUserId,
          userType: 0,
          score: 85,
          state: 'CLEARED',
          currentStep: 1,
          scenarioId: 'blackout_test_01',
        };

        try {
          // 1. 첫 번째 저장 성공
          await expect(
          service.savePlayResult(playId, playData)
          ).resolves.toBeUndefined();

          // 2. 동일한 결과를 다시 저장해도 오류 없이 성공하는지 확인
          await expect(
              service.savePlayResult(playId, playData)
              ).resolves.toBeUndefined();

          // 3. 재저장 이후에도 DB 기록이 정확히 1건인지 확인
          const [rows] = await verifyConnection.execute<CountRow[]>(
              `SELECT COUNT(*) AS cnt
              FROM user_play_log
              WHERE play_id = ?`,
              [playId],
          );

          expect(rows[0].cnt).toBe(1);


        } finally {
          await verifyConnection.execute(
            'DELETE FROM user_play_log WHERE play_id = ?',
            [playId],
          );
        }
    });


    test('동일한 playId에 서로 다른 결과를 저장하면 거절한다', async () => {
        const playId = `test-duplicate-${randomUUID()}`;

        const playData: PlayData = {
          userId: playTestUserId,
          userType: 0,
          score: 85,
          state: 'CLEARED',
          currentStep: 1,
          scenarioId: 'blackout_test_01',
        };

        try {
            await expect(
            service.savePlayResult(playId, playData)
          ).resolves.toBeUndefined();

          const modifiedPlayData = {
            ...playData,
            score: 80,
          };

          await expect(
            service.savePlayResult(playId, modifiedPlayData)
          ).rejects.toThrow('기존 플레이 결과와 저장 요청이 일치하지 않습니다.');

          const [rows] = await verifyConnection.execute<PlayResultRow[]>(
                `SELECT score
                FROM user_play_log
                WHERE play_id = ?`,
                [playId],
          );


          expect(rows.length).toBe(1);
          expect(rows[0].score).toBe(85);
        } finally {
            await verifyConnection.execute(
                    'DELETE FROM user_play_log WHERE play_id = ?',
                    [playId],
            );
        }





    });


    test('GIVEN_UP 상태의 플레이 결과는 MySQL에 저장하지 않는다', async () => {
        const playId = `test-givenup-${randomUUID()}`;

        const playData: PlayData = {
          userId: playTestUserId,
          userType: 0,
          score: 100,
          state: 'GIVEN_UP',
          currentStep: 1,
          scenarioId: 'blackout_test_01',
        };

        // 1. savePlayResult()가 저장을 거절하는지 검증
        await expect(
              service.savePlayResult(playId, playData)
        ).rejects.toThrow('이미 포기한 플레이는 저장할 수 없습니다.')
        // 2. MySQL에서 해당 playId 조회
        const [rows] = await verifyConnection.execute<PlayResultRow[]>(
          `SELECT user_no, scenario_id, score, result_state
          FROM user_play_log
          WHERE play_id = ?`,
          [playId],
        );


        // 3. 실제 저장된 결과가 0건인지 검증
        expect(rows.length).toBe(0);

    });
});

test('신규 게스트 세션은 7일 동안 유효하다', async () => {

    const tokenHash = randomBytes(32).toString('hex');

    let userId: number | undefined;

    try {
        userId = await service.createGuestWithSession(tokenHash);

        const [rows] =
            await verifyConnection.execute<GuestSessionExpiryRow[]>(
                `SELECT
                    user_no,
                    TIMESTAMPDIFF(
                        SECOND,
                        UTC_TIMESTAMP(),
                        expires_at
                    ) AS remaining_seconds
                FROM guest_sessions
                WHERE token_hash = ?`,
                [tokenHash],
            );

        expect(rows).toHaveLength(1);
        expect(rows[0].user_no).toBe(userId);

        expect(rows[0].remaining_seconds)
            .toBeGreaterThanOrEqual(604790);

        expect(rows[0].remaining_seconds)
            .toBeLessThanOrEqual(604800);

        expect(await service.findGuestUserId(tokenHash))
            .toBe(userId);

    } finally {
        await verifyConnection.execute(
            'DELETE FROM guest_sessions WHERE token_hash = ?',
            [tokenHash],
        );

        if (userId !== undefined) {
            await verifyConnection.execute(
                'DELETE FROM users WHERE user_no = ?',
                [userId],
            );
        }
    }
});


test('만료된 게스트 세션으로는 인증할 수 없다', async () => {

    const tokenHash = randomBytes(32).toString('hex');

    let userId: number | undefined;

    try {
        userId = await service.createGuestWithSession(tokenHash);

        expect(await service.findGuestUserId(tokenHash))
            .toBe(userId);

        await verifyConnection.execute(
            `UPDATE guest_sessions
            SET expires_at = DATE_SUB(
                UTC_TIMESTAMP(),
                INTERVAL 1 SECOND
            )
            WHERE token_hash = ?`,
            [tokenHash],
        );

        expect(await service.findGuestUserId(tokenHash))
            .toBeNull();

    } finally {
        await verifyConnection.execute(
            'DELETE FROM guest_sessions WHERE token_hash = ?',
            [tokenHash],
        );

        if (userId !== undefined) {
            await verifyConnection.execute(
                'DELETE FROM users WHERE user_no = ?',
                [userId],
            );
        }
    }
});


describe('만료 게스트 정리', () => {
    const userIds: number[] = [];

    async function createGuest(expiredHours: number | null): Promise<number> {
        const tokenHash = randomBytes(32).toString('hex');
        const userId = await service.createGuestWithSession(tokenHash);
        userIds.push(userId);

        if (expiredHours !== null) {
            await verifyConnection.execute(
                `UPDATE guest_sessions
                SET expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? HOUR)
                WHERE token_hash = ?`,
                [expiredHours, tokenHash],
            );
        }

        return userId;
    }

    async function countRows(table: string, userId: number): Promise<number> {
        const [rows] = await verifyConnection.execute<CountRow[]>(
            `SELECT COUNT(*) AS cnt FROM ${table} WHERE user_no = ?`,
            [userId],
        );

        return rows[0].cnt;
    }

    afterAll(async () => {
        for (const userId of userIds) {
            for (const table of [
                'user_play_log',
                'user_play_log_v2',
                'guest_sessions',
                'users',
            ]) {
                await verifyConnection.execute(
                    `DELETE FROM ${table} WHERE user_no = ?`,
                    [userId],
                );
            }
        }
    });

    test('기록이 없는 만료 게스트만 사용자 행까지 삭제한다', async () => {
        const expired = await createGuest(48);
        const withinGrace = await createGuest(1);
        const active = await createGuest(null);
        const pending = await createGuest(48);
        const withV1Log = await createGuest(48);
        const withV2Log = await createGuest(48);

        await verifyConnection.execute(
            `INSERT INTO user_play_log
                (play_id, user_no, scenario_id, score, result_state, finished_at)
            VALUES (?, ?, 'cleanup_test', 0, 'CLEARED', UTC_TIMESTAMP(6))`,
            [`cleanup-${randomUUID()}`, withV1Log],
        );
        await verifyConnection.execute(
            `INSERT INTO user_play_log_v2
                (play_id, user_no, scenario_id, scenario_version, result_state,
                 ending_id, story_time_minutes, play_version, finished_at)
            VALUES (?, ?, 'cleanup_test', '1', 'CLEARED', 'END', 1, 1, UTC_TIMESTAMP(6))`,
            [`cleanup-${randomUUID()}`, withV2Log],
        );

        expect(await service.deleteExpiredGuests([pending], 500))
            .toBeGreaterThanOrEqual(3);

        // [세션 수, 사용자 수]
        const remaining = async (userId: number) => [
            await countRows('guest_sessions', userId),
            await countRows('users', userId),
        ];

        expect(await remaining(expired)).toEqual([0, 0]);
        expect(await remaining(withinGrace)).toEqual([1, 1]);
        expect(await remaining(active)).toEqual([1, 1]);
        expect(await remaining(pending)).toEqual([1, 1]);
        expect(await remaining(withV1Log)).toEqual([0, 1]);
        expect(await remaining(withV2Log)).toEqual([0, 1]);
        expect(await countRows('user_play_log', withV1Log)).toBe(1);
        expect(await countRows('user_play_log_v2', withV2Log)).toBe(1);

        // 저장 대기가 끝나면 다음 정리에서 삭제됩니다.
        await service.deleteExpiredGuests([], 500);
        expect(await remaining(pending)).toEqual([0, 0]);
    }, 30_000); // 커밋이 많아 느린 디스크에서는 기본 제한 5초를 넘을 수 있습니다.
});
