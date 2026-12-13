import {
    Injectable,
    type OnApplicationBootstrap,
    type OnModuleDestroy,
} from '@nestjs/common';

import { PlaysService } from './plays.service.js';

const RECOVERY_INTERVAL_MS = 60_000;

@Injectable()
export class PlayRecoveryBootstrapService
    implements OnApplicationBootstrap, OnModuleDestroy {

    private recoveryTimer: ReturnType<typeof setInterval> | null = null;
    private running: Promise<void> | null = null;
    private readonly shutdown = new AbortController();

    constructor(
        private readonly playsService: PlaysService,
    ) {}

    async onApplicationBootstrap(): Promise<void> {
        if (process.env.NODE_ENV === 'test') {
            return;
        }

        // 서버 시작 시 즉시 한 번 복구
        await this.recoverOnce();

        // 중복 타이머 생성 방지. 최초 복구 중에 종료가 시작됐다면 예약하지 않음
        if (this.recoveryTimer !== null || this.shutdown.signal.aborted) {
            return;
        }

        // 이후 60초 간격으로 재시도
        this.recoveryTimer = setInterval(() => {
            void this.recoverOnce();
        }, RECOVERY_INTERVAL_MS);

        this.recoveryTimer.unref();
    }

    // DB와 Redis 연결은 이 훅이 모두 끝난 뒤에 닫히므로 진행 중인 복구를 기다립니다.
    async onModuleDestroy(): Promise<void> {
        this.shutdown.abort();

        if (this.recoveryTimer !== null) {
            clearInterval(this.recoveryTimer);
            this.recoveryTimer = null;
        }

        await this.running;
    }

    private async recoverOnce(): Promise<void> {
        // 동일 인스턴스에서 복구 작업 중복 실행 방지
        if (this.running !== null || this.shutdown.signal.aborted) {
            return;
        }

        this.running = this.recover();

        try {
            await this.running;
        } finally {
            this.running = null;
        }
    }

    private async recover(): Promise<void> {
        const { signal } = this.shutdown;

        try {
            await this.playsService.recoverPendingPlayResults(signal);
        } catch (error: unknown) {
            console.error(
                'V1 pending 복구 실행 실패:',
                error,
            );
        }

        if (signal.aborted) {
            return;
        }

        try {
            await this.playsService.recoverPendingPlayResultsV2(signal);
        } catch (error: unknown) {
            console.error(
                'V2 pending 복구 실행 실패:',
                error,
            );
        }
    }
}