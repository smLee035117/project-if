import type { Request } from 'express';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { isLocalDevelopmentRequest } from './development-access.js';

function requestFrom(ip: string, forwardedFor?: string): Request {
    return {
        ip,
        headers: { 'x-forwarded-for': forwardedFor },
        socket: { remoteAddress: ip },
    } as unknown as Request;
}

beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('TRUST_PROXY_HOPS', '0');
});

afterEach(() => {
    vi.unstubAllEnvs();
});

it('로컬 개발 환경의 직접 요청만 허용한다', () => {
    expect(isLocalDevelopmentRequest(requestFrom('127.0.0.1'))).toBe(true);
    expect(isLocalDevelopmentRequest(requestFrom('203.0.113.7'))).toBe(false);
});

it.each(['production', 'local', 'test', undefined])(
    '환경=%s에서는 허용하지 않는다',
    (environment) => {
        vi.stubEnv('NODE_ENV', environment);

        expect(isLocalDevelopmentRequest(requestFrom('127.0.0.1'))).toBe(false);
    },
);

it('같은 컴퓨터의 프록시를 거친 요청은 허용하지 않는다', () => {
    expect(isLocalDevelopmentRequest(requestFrom('127.0.0.1', '203.0.113.7')))
        .toBe(false);
    expect(isLocalDevelopmentRequest(requestFrom('127.0.0.1', '127.0.0.1')))
        .toBe(false);

    vi.stubEnv('TRUST_PROXY_HOPS', '1');
    expect(isLocalDevelopmentRequest(requestFrom('127.0.0.1'))).toBe(false);
});

it('가공된 요청 IP와 표준 Forwarded 헤더를 로컬 권한의 근거로 쓰지 않는다', () => {
    const forwardedIp = requestFrom('203.0.113.7');
    Object.defineProperty(forwardedIp, 'ip', { value: '127.0.0.1' });
    expect(isLocalDevelopmentRequest(forwardedIp)).toBe(false);

    const localProxy = requestFrom('127.0.0.1');
    localProxy.headers.forwarded = 'for=203.0.113.7';
    expect(isLocalDevelopmentRequest(localProxy)).toBe(false);
});
