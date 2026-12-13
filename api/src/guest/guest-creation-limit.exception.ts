import { HttpException, HttpStatus } from '@nestjs/common';

export class GuestCreationLimitException extends HttpException {
    constructor(readonly retryAfterSeconds: number) {
        super(
            {
                statusCode: HttpStatus.TOO_MANY_REQUESTS,
                message: '새 게스트 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
                error: 'Too Many Requests',
            },
            HttpStatus.TOO_MANY_REQUESTS,
        );
    }
}
