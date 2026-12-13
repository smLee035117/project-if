import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';

import { createClient } from 'redis';

import type { LegacyPendingPlayData } from '../plays/types/legacy-pending-play.js';

import type { PlayDataV2 } from '../plays/types/play-v2.js';

import {
    GUEST_CREATION_LIMIT,
    GUEST_CREATION_WINDOW_SECONDS,
} from '../config/session-policy.js';


export type SavePlayV2Result =
    | 'CREATED'
    | 'PLAY_ID_CONFLICT'
    | 'ACTIVE_PLAY_EXISTS';


@Injectable()
export class RedisService
  implements OnModuleInit, OnModuleDestroy {

  // Redis 클라이언트 속성 선언
  private readonly client: ReturnType<typeof createClient>;

  constructor() {
    this.client = createClient({
        url: process.env.REDIS_URL
            ?? 'redis://127.0.0.1:6379',
    });
  }

  async onModuleInit(): Promise<void> {
    this.client.on('error', (error) => {
      console.error('Redis 오류:', error);
    });

    await this.client.connect();

    const result = await this.client.ping();
    console.log(result);
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.close();
  }

  async getPendingPlayResult(playId: string): Promise<LegacyPendingPlayData | null> {
    const value = await this.client.get(`pending:play-result:${playId}`);

    if (value === null) {
        return null;
    }

     const data: LegacyPendingPlayData = JSON.parse(value);

     return data;

  }




  async deletePendingPlayResult(playId: string): Promise<void> {

      const pendingKey = `pending:play-result:${playId}`;
      await this.client.del(pendingKey);

  }



  async scanPendingPlayIds(): Promise<string[]> {
      const prefix = 'pending:play-result:';
      const playIds = new Set<string>();

      for await (const keys of this.client.scanIterator({
        MATCH: `${prefix}*`,
        COUNT: 100,
      })) {
        // 검색된 key에서 playId 추출

        for (const key of keys) {
          const playId = key.slice(prefix.length);

          // playIds에 추가
          playIds.add(playId);
        }




      }

      return [...playIds];

  }


    async savePlayV2(
        playId: string,
        data: PlayDataV2,
    ): Promise<SavePlayV2Result> {

        const playKey = `play:v2:${playId}`;
        const activeKey = `active:v2:${data.userId}:${data.scenarioId}`;

        const script = `
        local value = redis.call('GET', KEYS[1])

        if value then
            return 0
        end

        local activePlayId = redis.call('GET', KEYS[2])

        if activePlayId then
            local key = 'play:v2:' .. activePlayId
            local activeValue = redis.call('GET', key)

            if activeValue then
                local data = cjson.decode(activeValue)
                local checkData = cjson.decode(ARGV[1])

                if data.state == 'PLAYING' and
                    data.userId == checkData.userId and
                    data.scenarioId == checkData.scenarioId then
                    return 2
                end
            end
        end

        redis.call('SET', KEYS[1], ARGV[1], 'EX', 3600)
        redis.call('SET', KEYS[2], ARGV[2], 'EX', 3600)

        return 1
    `;

        const result = await this.client.eval(script, {
            keys: [playKey, activeKey],
            arguments: [
                JSON.stringify(data),
                playId,
            ],
        });

        switch (result) {
            case 0:
                return 'PLAY_ID_CONFLICT';

            case 1:
                return 'CREATED';

            case 2:
                return 'ACTIVE_PLAY_EXISTS';

            default:
                throw new Error('알 수 없는 V2 플레이 저장 결과입니다.');
        }
    }

  async getPlayV2(
      playId: string,
  ): Promise<PlayDataV2 | null> {
      const value = await this.client.get(`play:v2:${playId}`);

      if (value === null) {
          return null;
      }

      return JSON.parse(value) as PlayDataV2;
  }


    async getActivePlayIdV2(
        userId: number,
        scenarioId: string,
    ): Promise<string | null> {

        return await this.client.get(
            `active:v2:${userId}:${scenarioId}`,
        );

    }


  async updatePlayV2IfVersion(
    playId: string,
    expectedVersion: number,
    nextData: PlayDataV2,
  ): Promise<boolean> {
      if (
          !Number.isSafeInteger(expectedVersion) ||
          expectedVersion < 0 ||
          nextData.version !== expectedVersion + 1
      ) {
          throw new Error(
              'V2 플레이 버전이 올바르지 않습니다.',
          );
      }

      const playKey = `play:v2:${playId}`;
      const pendingKey = `pending:v2:play-result:${playId}`;
      const activeKey = `active:v2:${nextData.userId}:${nextData.scenarioId}`;

      const script = `
          local value = redis.call('GET', KEYS[1])

          if not value then
              return 0
          end

          local current = cjson.decode(value)

          if current.state ~= 'PLAYING' then
              return 0
          end

          if current.version ~= tonumber(ARGV[1]) then
              return 0
          end

          local nextData = cjson.decode(ARGV[2])

          if nextData.version ~= current.version + 1 then
              return redis.error_reply('Invalid next version')
          end

          if current.userId ~= nextData.userId or
            current.scenarioId ~= nextData.scenarioId or
            current.scenarioVersion ~= nextData.scenarioVersion then
              return redis.error_reply('Play identity mismatch')
          end

          local nextState = nextData.state

          if nextState ~= 'PLAYING' and
            nextState ~= 'CLEARED' and
            nextState ~= 'FAILED' and
            nextState ~= 'GIVEN_UP' then
              return redis.error_reply('Invalid play state')
          end

          local isFinished =
              nextState == 'CLEARED' or
              nextState == 'FAILED'

          if isFinished then
              if type(nextData.endingId) ~= 'string' or
                nextData.endingId == '' then
                  return redis.error_reply('Missing ending ID')
              end

              if redis.call('EXISTS', KEYS[2]) ~= 0 then
                  return redis.error_reply('Pending result already exists')
              end

              redis.call('SET', KEYS[2], ARGV[2])
          end

          redis.call('SET', KEYS[1], ARGV[2], 'EX', 3600)

            local activePlayId = redis.call('GET', KEYS[3])

            if activePlayId == ARGV[3] then
                 if nextState == 'PLAYING' then
                redis.call('EXPIRE', KEYS[3], 3600)
                else
                redis.call('DEL', KEYS[3])
                end

            end

          return 1
      `;

      const result = await this.client.eval(script, {
          keys: [playKey, pendingKey, activeKey],
          arguments: [
              String(expectedVersion),
              JSON.stringify(nextData),
              playId,
          ],
      });

      return result === 1;
  }

  async getPendingPlayResultV2(
      playId: string,
  ): Promise<PlayDataV2 | null> {
      const key = `pending:v2:play-result:${playId}`;

      const value = await this.client.get(key);

      if (value === null) {
          return null;
      }

      return JSON.parse(value) as PlayDataV2;
  }

  async deletePendingPlayResultV2(
      playId: string,
  ): Promise<void> {
      const key = `pending:v2:play-result:${playId}`;

      await this.client.del(key);
  }

  async scanPendingPlayIdsV2(): Promise<string[]> {
      const prefix = 'pending:v2:play-result:';
      const playIds = new Set<string>();

      for await (const keys of this.client.scanIterator({
          MATCH: `${prefix}*`,
          COUNT: 100,
      })) {
          for (const key of keys) {
              playIds.add(key.slice(prefix.length));
          }
      }

      return [...playIds];
  }

  // MySQL 저장을 기다리는 V1·V2 결과의 사용자 ID를 반환합니다.
  async getPendingResultUserIds(): Promise<number[]> {
      const userIds = new Set<number>();

      for (const playId of await this.scanPendingPlayIds()) {
          const data = await this.getPendingPlayResult(playId);
          if (data !== null) userIds.add(data.userId);
      }

      for (const playId of await this.scanPendingPlayIdsV2()) {
          const data = await this.getPendingPlayResultV2(playId);
          if (data !== null) userIds.add(data.userId);
      }

      return [...userIds];
  }

  // 새 게스트 발급 횟수를 기록합니다. 한도를 넘으면 다시 시도할 수 있을 때까지의 초를 반환합니다.
  async consumeGuestCreation(clientIpKey: string): Promise<number | null> {
      const script = `
          local count = redis.call('INCR', KEYS[1])

          if count == 1 then
              redis.call('EXPIRE', KEYS[1], ARGV[1])
          end

          if count <= tonumber(ARGV[2]) then
              return 0
          end

          return math.max(redis.call('TTL', KEYS[1]), 1)
      `;

      const retryAfter = Number(await this.client.eval(script, {
          keys: [`limit:guest-creation:${clientIpKey}`],
          arguments: [
              String(GUEST_CREATION_WINDOW_SECONDS),
              String(GUEST_CREATION_LIMIT),
          ],
      }));

      return retryAfter === 0 ? null : retryAfter;
  }

}
