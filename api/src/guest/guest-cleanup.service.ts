import {
    Injectable,
    type OnApplicationBootstrap,
    type OnApplicationShutdown,
} from '@nestjs/common';

import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../redis/redis.service.js';

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 500;

@Injectable()
export class GuestCleanupService
    implements OnApplicationBootstrap, OnApplicationShutdown {

    private timer: ReturnType<typeof setInterval> | null = null;
    private inProgress = false;
    private stopping = false;

    constructor(
        private readonly databaseService: DatabaseService,
        private readonly redisService: RedisService,
    ) {}

    onApplicationBootstrap(): void {
        if (process.env.NODE_ENV === 'test' || this.timer !== null) {
            return;
        }

        // 정리 작업이 서버 시작을 늦추지 않도록 기다리지 않습니다.
        void this.runOnce();

        this.timer = setInterval(() => {
            void this.runOnce();
        }, CLEANUP_INTERVAL_MS);

        this.timer.unref();
    }

    onApplicationShutdown(): void {
        this.stopping = true;

        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    async runOnce(): Promise<void> {
        if (this.inProgress) {
            return;
        }

        this.inProgress = true;

        try {
            // MySQL 저장을 기다리는 결과의 사용자를 지우면 외래 키 때문에 복구할 수 없습니다.
            // 목록을 확인하지 못하면 예외가 발생해 이번 정리를 건너뜁니다.
            const pendingUserIds =
                await this.redisService.getPendingResultUserIds();

            let deletedSessions: number;

            do {
                deletedSessions =
                    await this.databaseService.deleteExpiredGuests(
                        pendingUserIds,
                        CLEANUP_BATCH_SIZE,
                    );
            } while (
                deletedSessions === CLEANUP_BATCH_SIZE &&
                !this.stopping
            );
        } catch (error: unknown) {
            console.error('만료 게스트 정리 실패:', error);
        } finally {
            this.inProgress = false;
        }
    }
}
