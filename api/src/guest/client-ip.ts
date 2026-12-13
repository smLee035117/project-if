import type { Request } from 'express';

// IPv6 이용자는 보통 /64 대역 전체를 할당받으므로 앞 네 묶음만 사용합니다.
export function toClientIpKey(ip: string): string {
    const address = ip.split('%')[0].toLowerCase();

    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
    if (mapped) {
        return mapped[1];
    }

    if (!address.includes(':')) {
        return address;
    }

    const [head, tail] = address.split('::');
    const headGroups = head ? head.split(':') : [];
    const tailGroups = tail ? tail.split(':') : [];
    const omitted = tail === undefined
        ? 0
        : Math.max(0, 8 - headGroups.length - tailGroups.length);

    const groups = [
        ...headGroups,
        ...Array<string>(omitted).fill('0'),
        ...tailGroups,
    ];

    return `${groups
        .slice(0, 4)
        .map((group) => group.replace(/^0+(?=.)/, ''))
        .join(':')}::/64`;
}

export function getClientIpKey(request: Request): string {
    return toClientIpKey(
        request.ip ?? request.socket.remoteAddress ?? 'unknown',
    );
}

// 프록시 단계 수를 잘못 지정하면 클라이언트가 IP를 위조할 수 있으므로 명시한 값만 사용합니다.
export function parseTrustProxyHops(value: string | undefined): number {
    if (value === undefined || value.trim() === '') {
        return 0;
    }

    if (!/^\d+$/.test(value.trim())) {
        throw new Error('TRUST_PROXY_HOPS는 0 이상의 정수여야 합니다.');
    }

    return Number(value);
}
