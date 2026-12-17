import { Injectable, NotFoundException, UnauthorizedException, BadRequestException, ConflictException,InternalServerErrorException } from '@nestjs/common';
import { ScenarioNotFoundError } from './scenario-not-found-error.js';

import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../redis/redis.service.js';


import {
  generateGuestToken,
  hashGuestToken,
} from '../guest/guest-token.js';
import { GuestCreationLimitException } from '../guest/guest-creation-limit.exception.js';
import { createPlayId } from './play-id.js';


import { loadScenarioV2, ScenarioVersionNotFoundError } from './scenario-loader-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { buildPlayViewV2 } from './play-view-builder-v2.js';

import type { ScenarioV2 } from './types/scenario-v2.js';
import type { PlayDataV2 } from './types/play-v2.js';
import type { PlayViewV2 } from './types/play-view-v2.js';

import { executeActionV2 } from './action-engine-v2.js';
import { scenarioRegistry } from './scenario-registry-v2.js';


@Injectable()
export class PlaysService {

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly redisService: RedisService,
  ) {}



  async getOrCreateGuest(guestToken: string | undefined, clientIpKey: string) {
    // 기존 게스트 조회
    if (guestToken && /^[0-9a-f]{64}$/.test(guestToken)) {
      const tokenHash = hashGuestToken(guestToken);

      const userId =
        await this.databaseService.findGuestUserId(tokenHash);

      if (userId !== null) {
        return {
          userId,
          newToken: null,
        };
      }
    }

    // 쿠키 없이 반복 요청해 사용자 행을 무제한으로 만들지 못하게 합니다.
    const retryAfterSeconds =
      await this.redisService.consumeGuestCreation(clientIpKey);

    if (retryAfterSeconds !== null) {
      throw new GuestCreationLimitException(retryAfterSeconds);
    }

    // 신규 게스트 생성
    const newToken = generateGuestToken();
    const tokenHash = hashGuestToken(newToken);

    const userId =
      await this.databaseService.createGuestWithSession(tokenHash);

    return {
      userId,
      newToken,
    };
  }


  async recoverPendingPlayResults(signal?: AbortSignal): Promise<void> {


    const playIds = await this.redisService.scanPendingPlayIds();

    for (const playId of playIds) {
      // 서버 종료가 시작되면 남은 결과는 다음 시작 때 복구합니다.
      if (signal?.aborted) return;

      try {


        const pendingData =
          await this.redisService.getPendingPlayResult(playId);

        if (pendingData === null) {
          continue;
        }



        if('PLAYING' !== pendingData.state && 'GIVEN_UP' !== pendingData.state) {
          await this.databaseService.savePlayResult(playId,pendingData);

          await this.redisService.deletePendingPlayResult(playId);


        }



      } catch (error: unknown) {

        console.error(`복구 실패: ${playId}`, error);


      }
    }
  }


    private async loadScenarioV2ForApi(
    scenarioId: string,
    scenarioVersion?: string,
  ): Promise<ScenarioV2> {
    try {
      return await loadScenarioV2(scenarioId, scenarioVersion);
    } catch (error: unknown) {
      if (error instanceof ScenarioVersionNotFoundError && scenarioVersion !== undefined) {
        throw new ConflictException('저장된 시나리오 버전을 사용할 수 없습니다.');
      }
      if (error instanceof ScenarioNotFoundError) {
        throw new NotFoundException(
          'V2 시나리오를 찾을 수 없습니다.',
        );
      }

      throw error;
    }
  }

  /** A content version that was taken out of the registry on purpose. A registered version whose file is missing is not retired. */
  private isRetiredVersionV2({ scenarioId, scenarioVersion }: PlayDataV2): boolean {
    if (!Object.hasOwn(scenarioRegistry, scenarioId)) return false;
    if (typeof scenarioVersion !== 'string' || scenarioVersion.length === 0) return false;
    return !Object.hasOwn(scenarioRegistry[scenarioId].versions, scenarioVersion);
  }

  /** Ends an in-progress play of a retired version so it no longer blocks a new one. Gives up leave no result record. */
  private async retirePlayV2(playId: string, playData: PlayDataV2): Promise<void> {
    if (playData.state !== 'PLAYING') return;
    await this.redisService.updatePlayV2IfVersion(playId, playData.version, {
      ...playData,
      version: playData.version + 1,
      state: 'GIVEN_UP',
    });
  }

  /**
   * Startup sweep: ends every in-progress play whose content version was taken out of the registry.
   * Plays that another instance creates later are still caught when they are next accessed.
   */
  async retirePlaysOfRemovedVersionsV2(signal?: AbortSignal): Promise<number> {
    let retired = 0;
    for (const playId of await this.redisService.scanPlayIdsV2()) {
      if (signal?.aborted) break;
      const playData = await this.redisService.getPlayV2(playId);
      if (playData === null || playData.state !== 'PLAYING' || !this.isRetiredVersionV2(playData)) continue;
      await this.retirePlayV2(playId, playData);
      retired++;
    }
    return retired;
  }

  private loadStoredScenarioV2({ scenarioId, scenarioVersion }: PlayDataV2): Promise<ScenarioV2> {
    if (typeof scenarioVersion !== 'string' || scenarioVersion.length === 0) {
      throw new ConflictException('저장된 시나리오 버전을 사용할 수 없습니다.');
    }
    return this.loadScenarioV2ForApi(scenarioId, scenarioVersion);
  }

  async startPlayV2(
    scenarioId: string,
    guestToken: string | undefined,
    clientIpKey: string,
  ): Promise<{
    playId: string;
    view: PlayViewV2;
    newToken: string | null;
  }> {
    // 시나리오 검증
    const scenario =
      await this.loadScenarioV2ForApi(scenarioId);

    // 기존 게스트 인증 구조 재사용
    const { userId, newToken } =
      await this.getOrCreateGuest(guestToken, clientIpKey);

    // V2 초기 상태 생성
    const playData = createInitialPlayDataV2(
      scenario,
      userId,
      0,
    );

    // 외부 공개 데이터 구성
    const view = buildPlayViewV2(playData, scenario);

    // Redis에 V2 데이터 저장
    const playId = createPlayId();

    let saveResult = await this.redisService.savePlayV2(
      playId,
      playData,
    );

    if (saveResult === 'ACTIVE_PLAY_EXISTS') {
      const activePlayId = await this.redisService.getActivePlayIdV2(userId, scenarioId);
      const active = activePlayId === null ? null : await this.redisService.getPlayV2(activePlayId);
      if (activePlayId !== null && active !== null && active.userId === userId && this.isRetiredVersionV2(active)) {
        await this.retirePlayV2(activePlayId, active);
        saveResult = await this.redisService.savePlayV2(playId, playData);
      }
    }



    if (saveResult === 'PLAY_ID_CONFLICT') {
        throw new InternalServerErrorException(
            '플레이 ID 생성에 실패했습니다.',
        );
    }

    if (saveResult === 'ACTIVE_PLAY_EXISTS') {
        throw new ConflictException(
            '이미 진행 중인 플레이가 존재합니다.',
        );
    }


    return {
      playId,
      view,
      newToken,
    };
  }


    private async requireGuestUserId(
        guestToken?: string,
    ): Promise<number> {


        if (!guestToken || !/^[0-9a-f]{64}$/.test(guestToken)) {
            throw new UnauthorizedException('게스트 인증이 필요합니다.');
        }

        const tokenHash = hashGuestToken(guestToken);

        const userId =
            await this.databaseService.findGuestUserId(tokenHash);
        if (userId === null) {
            throw new UnauthorizedException('유효하지 않은 게스트 세션입니다.');
        }

        return userId;
    }


    async getActivePlayV2ForGuest(
        scenarioId: string,
        guestToken?: string,
    ): Promise<{
        playId: string;
        view: PlayViewV2;
    } | null> {

        const userId =
            await this.requireGuestUserId(guestToken);

        const playId = await this.redisService.getActivePlayIdV2(userId,scenarioId);

        if (playId === null) {
            return null;
        }

        const playData =
            await this.redisService.getPlayV2(playId);


        if (playData === null || playData.userId !== userId || playData.scenarioId !== scenarioId || playData.state !== 'PLAYING') {
            return null;
        }

        if (this.isRetiredVersionV2(playData)) {
            await this.retirePlayV2(playId, playData);
            return null;
        }



        const scenario = await this.loadStoredScenarioV2(playData);

        const view = buildPlayViewV2(
            playData,
            scenario,
        );


        return {
            playId,
            view,
        };



    }



    async getPlayDataV2ForGuest(
        playId: string,
        guestToken?: string,
    ): Promise<PlayDataV2> {

        const userId =
            await this.requireGuestUserId(guestToken);

        const playData =
            await this.redisService.getPlayV2(playId);

        if (
            playData === null ||
            playData.userId !== userId
        ) {
            throw new NotFoundException(
                '플레이를 찾을 수 없습니다.',
            );
        }

        if (this.isRetiredVersionV2(playData)) {
            await this.retirePlayV2(playId, playData);
            throw new NotFoundException(
                '시나리오가 업데이트되어 이 플레이는 만료되었습니다.',
            );
        }

        return playData;
    }
  async getPlayViewV2ForGuest(
    playId: string,
    guestToken?: string,
  ): Promise<PlayViewV2> {
    const playData =
      await this.getPlayDataV2ForGuest(
        playId,
        guestToken,
      );

    const scenario = await this.loadStoredScenarioV2(playData);

    return buildPlayViewV2(
      playData,
      scenario,
    );
  }

  async submitActionV2(
    playId: string,
    actionId: string,
    expectedVersion: number,
    guestToken?: string,
  ): Promise<{
    resultText: string;
    view: PlayViewV2;
  }> {
    const playData =
      await this.getPlayDataV2ForGuest(
        playId,
        guestToken,
      );

    if (
      playData.version !== expectedVersion ||
      playData.state !== 'PLAYING'
    ) {
      throw new ConflictException(
        '플레이 상태가 변경되었습니다. 다시 조회해 주세요.',
      );
    }

    const scenario = await this.loadStoredScenarioV2(playData);

    // 공개 조회 결과를 이용해 행동 존재 여부와
    // 실행 가능 여부를 먼저 검사합니다.
    const currentView = buildPlayViewV2(
      playData,
      scenario,
    );

    const action = currentView.actions.find(
      (item) => item.id === actionId,
    );

    if (!action) {
      throw new BadRequestException(
        '현재 장면에 존재하지 않는 행동입니다.',
      );
    }

    if (!action.available) {
      throw new ConflictException(
        '현재 상태에서 실행할 수 없는 행동입니다.',
      );
    }

    const result = executeActionV2(
      playData,
      scenario,
      actionId,
    );

    // 저장 전에 응답 생성까지 검증합니다.
    const nextView = buildPlayViewV2(
      result.playData,
      scenario,
    );

    const updated =
      await this.redisService.updatePlayV2IfVersion(
        playId,
        expectedVersion,
        result.playData,
      );

    if (!updated) {
      throw new ConflictException(
        '플레이 상태가 변경되었거나 만료되었습니다. 다시 조회해 주세요.',
      );
    }

    if (
        result.playData.state === 'CLEARED' ||
        result.playData.state === 'FAILED'
    ) {
        await this.databaseService.savePlayResultV2(
            playId,
            result.playData,
        );

        await this.redisService.deletePendingPlayResultV2(
            playId,
        );
    }

    return {
      resultText: result.resultText,
      view: nextView,
    };
  }


    async giveUpPlayV2(
        playId: string,
        expectedVersion: number,
        guestToken?: string,
    ): Promise<PlayViewV2> {

        const playData =
            await this.getPlayDataV2ForGuest(
                playId,
                guestToken,
            );

        if (
            playData.state !== 'PLAYING' ||
            playData.version !== expectedVersion
        ) {
            throw new ConflictException(
                '플레이 상태가 변경되었습니다. 다시 조회해 주세요.',
            );
        }

        const nextData: PlayDataV2 = {
            ...playData,
            version: playData.version + 1,
            state: 'GIVEN_UP',
        };

        const scenario = await this.loadStoredScenarioV2(playData);

        const nextView = buildPlayViewV2(
            nextData,
            scenario,
        );

        const updated =
            await this.redisService.updatePlayV2IfVersion(
                playId,
                expectedVersion,
                nextData,
            );

        if (!updated) {
            throw new ConflictException(
                '플레이 상태가 변경되었거나 만료되었습니다. 다시 조회해 주세요.',
            );
        }

        return nextView;
    }


  async recoverPendingPlayResultsV2(signal?: AbortSignal): Promise<void> {
      const playIds =
          await this.redisService.scanPendingPlayIdsV2();

      for (const playId of playIds) {
          if (signal?.aborted) return;

          try {
              const pendingData =
                  await this.redisService.getPendingPlayResultV2(
                      playId,
                  );

              if (pendingData === null) {
                  continue;
              }

              if (
                  pendingData.state !== 'CLEARED' &&
                  pendingData.state !== 'FAILED'
              ) {
                  console.error(
                      `V2 pending 상태 오류: ${playId}`,
                  );
                  continue;
              }

              await this.databaseService.savePlayResultV2(
                  playId,
                  pendingData,
              );

              await this.redisService.deletePendingPlayResultV2(
                  playId,
              );
          } catch (error: unknown) {
              console.error(
                  `V2 pending 복구 실패: ${playId}`,
                  error,
              );
          }
      }
  }

}
