import {
    Injectable,
    type OnApplicationBootstrap,
    type OnModuleDestroy,
} from '@nestjs/common';

import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../redis/redis.service.js';

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 100;

@Injectable()
export class GuestCleanupService
    implements OnApplicationBootstrap, OnModuleDestroy {

    private timer: ReturnType<typeof setInterval> | null = null;
    private running: Promise<void> | null = null;
    private stopping = false;

    constructor(
        private readonly databaseService: DatabaseService,
        private readonly redisService: RedisService,
    ) {}

    onApplicationBootstrap(): void {
        if (
            process.env.NODE_ENV === 'test' ||
            this.timer !== null ||
            this.stopping
        ) {
            return;
        }

        // 정리 작업이 서버 시작을 늦추지 않도록 기다리지 않습니다.
        void this.runOnce();

        this.timer = setInterval(() => {
            void this.runOnce();
        }, CLEANUP_INTERVAL_MS);

        this.timer.unref();
    }

    // DB와 Redis 연결은 이 훅이 모두 끝난 뒤에 닫히므로 진행 중인 묶음을 기다립니다.
    async onModuleDestroy(): Promise<void> {
        this.stopping = true;

        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }

        await this.running;
    }

    async runOnce(): Promise<void> {
        if (this.running !== null || this.stopping) {
            return;
        }

        this.running = this.cleanUp();

        try {
            await this.running;
        } finally {
            this.running = null;
        }
    }

    private async cleanUp(): Promise<void> {
        try {
            let selectedSessions: number;

            do {
                // 보존할 세션 목록의 신뢰성을 묶음마다 다시 확인합니다.
                const pendingUserIds =
                    await this.redisService.getPendingResultUserIds();

                if (this.stopping) {
                    return;
                }

                selectedSessions =
                    await this.databaseService.deleteExpiredGuestSessions(
                        pendingUserIds,
                        CLEANUP_BATCH_SIZE,
                    );
            } while (
                selectedSessions === CLEANUP_BATCH_SIZE &&
                !this.stopping
            );
        } catch (error: unknown) {
            console.error('만료 게스트 세션 정리 중단:', error);
        }
    }
}
