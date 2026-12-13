import type { Request } from 'express';

import { parseTrustProxyHops } from '../guest/client-ip.js';
import { isLoopbackRequest } from './local-request.js';

// 같은 컴퓨터의 프록시나 터널을 거친 외부 요청도 소켓 주소는 loopback이므로,
// 프록시를 거쳤다고 볼 수 있으면 로컬 개발 요청으로 인정하지 않습니다.
export function isLocalDevelopmentRequest(request: Request): boolean {
    return process.env.NODE_ENV === 'development' &&
        parseTrustProxyHops(process.env.TRUST_PROXY_HOPS) === 0 &&
        request.headers['x-forwarded-for'] === undefined &&
        request.headers.forwarded === undefined &&
        (request.ip === undefined || request.ip === request.socket.remoteAddress) &&
        isLoopbackRequest(request);
}
