import { BlockList, isIP } from 'node:net';

import type { Request } from 'express';

const MAX_TRUST_PROXY_HOPS = 10;

interface TrustedProxies {
    hops: number;
    addresses: BlockList;
}

// 포트가 붙은 IPv6는 대괄호로 구분합니다. 대괄호 없는 IPv6는 주소 전체를 사용합니다.
function parseAddress(value: string): string | null {
    const text = value.trim();
    const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
    const ipv4WithPort = /^([\d.]+):(\d+)$/.exec(text);
    const address = bracketed?.[1] ?? ipv4WithPort?.[1] ?? text;
    const port = bracketed?.[2] ?? ipv4WithPort?.[2];
    const version = isIP(address);

    if (!version || (bracketed && version !== 6) ||
        (port !== undefined && Number(port) > 65535)) {
        return null;
    }

    return address.split('%')[0];
}

// 같은 이용자를 같은 키로 묶습니다. IP가 아니면 null을 반환합니다.
export function toClientIpKey(value: string): string | null {
    const address = parseAddress(value);
    if (address === null) {
        return null;
    }

    if (isIP(address) === 4) {
        return address;
    }

    // URL이 IPv6의 여러 표기를 16진수 묶음과 '::' 하나만 쓰는 표준 표기로 바꿉니다.
    const [head, tail] = new URL(`http://[${address}]/`)
        .hostname.slice(1, -1).split('::');
    const headGroups = head ? head.split(':') : [];
    const tailGroups = tail ? tail.split(':') : [];
    const groups = [
        ...headGroups,
        ...Array<string>(8 - headGroups.length - tailGroups.length).fill('0'),
        ...tailGroups,
    ];

    // ::ffff:a.b.c.d는 IPv6 소켓으로 들어온 IPv4 주소입니다.
    if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
        return groups.slice(6).flatMap((group) => {
            const bits = parseInt(group, 16);
            return [bits >> 8, bits & 0xff];
        }).join('.');
    }

    // IPv6 이용자는 보통 /64 대역 전체를 할당받으므로 앞 네 묶음만 사용합니다.
    return `${groups.slice(0, 4).join(':')}::/64`;
}

// 발급 제한에만 전달 주소를 사용합니다. Express와 개발 경로의 접근 판정은 별개입니다.
export function getClientIpKey(
    request: Request,
    proxies: TrustedProxies,
): string {
    const remote = request.socket.remoteAddress ?? '';
    const socketKey = toClientIpKey(remote) ?? 'unknown';
    const trustsAddress = (value: string) => {
        const address = parseAddress(value);
        return address !== null && proxies.addresses.check(
            address,
            isIP(address) === 4 ? 'ipv4' : 'ipv6',
        );
    };

    if (proxies.hops === 0 || !trustsAddress(remote)) {
        return socketKey;
    }

    const forwarded = String(request.headers['x-forwarded-for'] ?? '').split(',');
    const clientIndex = forwarded.length - proxies.hops;
    if (clientIndex < 0 || !forwarded.slice(clientIndex + 1).every(trustsAddress)) {
        return socketKey;
    }

    return toClientIpKey(forwarded[clientIndex]) ?? socketKey;
}

// 프록시 단계 수를 잘못 지정하면 클라이언트가 IP를 위조할 수 있으므로 명시한 값만 사용합니다.
export function parseTrustProxyHops(value: string | undefined): number {
    const text = value?.trim() ?? '';

    if (text === '') {
        return 0;
    }

    if (!/^\d+$/.test(text) || Number(text) > MAX_TRUST_PROXY_HOPS) {
        throw new Error(
            `TRUST_PROXY_HOPS는 0 이상 ${MAX_TRUST_PROXY_HOPS} 이하의 정수여야 합니다.`,
        );
    }

    return Number(text);
}

export function readTrustedProxies(
    hopSetting: string | undefined,
    addressSetting: string | undefined,
): TrustedProxies {
    const hops = parseTrustProxyHops(hopSetting);
    const addresses = new BlockList();
    const entries = addressSetting?.trim() ? addressSetting.split(',') : [];

    if (hops > 0 && entries.length === 0) {
        throw new Error('프록시를 사용하려면 TRUST_PROXY_ADDRESSES를 지정해야 합니다.');
    }

    for (const entry of entries) {
        const [address, prefix, extra] = entry.trim().split('/');
        const version = isIP(address);
        const family = version === 4 ? 'ipv4' : 'ipv6';
        const maxBits = version === 4 ? 32 : 128;

        if (!version || address.includes('%') || extra !== undefined ||
            (prefix !== undefined && (!/^\d+$/.test(prefix) ||
                Number(prefix) < 1 || Number(prefix) > maxBits))) {
            throw new Error('TRUST_PROXY_ADDRESSES에는 신뢰하는 프록시의 IP 또는 CIDR을 지정해야 합니다.');
        }

        if (prefix === undefined) {
            addresses.addAddress(address, family);
        } else {
            addresses.addSubnet(address, Number(prefix), family);
        }
    }

    return { hops, addresses };
}
