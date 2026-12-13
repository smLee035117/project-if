import type { Request } from 'express';
import { describe, expect, it } from 'vitest';

import {
    getClientIpKey,
    parseTrustProxyHops,
    readTrustedProxies,
    toClientIpKey,
} from './client-ip.js';

describe('toClientIpKey', () => {
    it.each([
        ['203.0.113.7', '203.0.113.7'],
        [' 203.0.113.7 ', '203.0.113.7'],
        ['203.0.113.7:51000', '203.0.113.7'],
        ['::ffff:203.0.113.7', '203.0.113.7'],
        ['::FFFF:cb00:7107', '203.0.113.7'],
        ['0:0:0:0:0:ffff:cb00:7107', '203.0.113.7'],
        ['[::ffff:203.0.113.7]:51000', '203.0.113.7'],
        ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
        ['2001:0DB8:0001:0002::9', '2001:db8:1:2::/64'],
        ['[2001:db8:1:2::9]', '2001:db8:1:2::/64'],
        ['[2001:db8:1:2::9]:51000', '2001:db8:1:2::/64'],
        ['2001:db8::1', '2001:db8:0:0::/64'],
        ['fe80::1%eth0', 'fe80:0:0:0::/64'],
        ['::1', '0:0:0:0::/64'],
        ['::', '0:0:0:0::/64'],
    ])('%s를 %s로 묶는다', (ip, expected) => {
        expect(toClientIpKey(ip)).toBe(expected);
    });

    it.each([
        '', 'unknown', '999.1.1.1', '1.2.3', '1.2.3.4:', '1:2:3', ':::',
        '2001:db8::1::2', '[::1', '1.2.3.4, 5.6.7.8',
        '203.0.113.7:65536', '[2001:db8::1]:65536', '[203.0.113.7]', '1.2.3.4%eth0',
    ])('IP가 아닌 값 "%s"는 거부한다', (value) => {
        expect(toClientIpKey(value)).toBeNull();
    });
});

describe('getClientIpKey', () => {
    const proxyIp = '10.0.0.9';

    function keyOf(
        forwardedFor: string | undefined,
        hops: number,
        remoteAddress: string | undefined = proxyIp,
    ): string {
        return getClientIpKey({
            headers: { 'x-forwarded-for': forwardedFor },
            socket: { remoteAddress },
        } as unknown as Request, readTrustedProxies(String(hops), '10.0.0.8/31'));
    }

    it('신뢰하는 프록시가 없으면 헤더를 무시한다', () => {
        expect(keyOf('203.0.113.7', 0)).toBe(proxyIp);
    });

    it('신뢰 목록 밖에서 직접 들어온 헤더를 무시한다', () => {
        expect(keyOf('203.0.113.7', 1, '10.0.0.10')).toBe('10.0.0.10');
        expect(keyOf('203.0.113.7', 1, '::ffff:10.0.0.9')).toBe('203.0.113.7');
    });

    it('신뢰하는 단계만큼만 오른쪽에서부터 센다', () => {
        const forwardedFor = '198.51.100.1, 203.0.113.7, 10.0.0.8';

        expect(keyOf(forwardedFor, 1)).toBe('10.0.0.8');
        expect(keyOf(forwardedFor, 2)).toBe('203.0.113.7');
    });

    it('클라이언트가 앞에 붙인 값이나 포트를 바꿔도 키가 같다', () => {
        expect(keyOf('1.1.1.1, 203.0.113.7:1000', 1)).toBe('203.0.113.7');
        expect(keyOf('2.2.2.2, 203.0.113.7:2000', 1)).toBe('203.0.113.7');
    });

    it('헤더가 없거나 IP가 아니면 소켓 주소를 사용한다', () => {
        expect(keyOf(undefined, 1)).toBe(proxyIp);
        expect(keyOf('', 1)).toBe(proxyIp);
        expect(keyOf('203.0.113.7, unknown', 1)).toBe(proxyIp);
    });

    it('전달 경로가 짧거나 중간 프록시가 신뢰 목록에 없으면 소켓 주소를 사용한다', () => {
        expect(keyOf('203.0.113.7', 2)).toBe(proxyIp);
        expect(keyOf('203.0.113.7, 10.0.0.10', 2)).toBe(proxyIp);
    });

    it('소켓 주소도 알 수 없으면 한 키로 묶는다', () => {
        expect(getClientIpKey({
            headers: {},
            socket: {},
        } as unknown as Request, readTrustedProxies(undefined, undefined))).toBe('unknown');
    });
});

describe('readTrustedProxies', () => {
    it('단계 수를 지정하면 프록시 주소도 지정해야 한다', () => {
        expect(() => readTrustedProxies('1', undefined)).toThrow('TRUST_PROXY_ADDRESSES');
        expect(() => readTrustedProxies('1', '203.0.113.1,2001:db8::/64')).not.toThrow();
    });

    it.each(['unknown', '192.0.2.1:8080', '192.0.2.1/33', '::/0', '192.0.2.1/,'])
        ('잘못된 신뢰 주소 %s를 거부한다', (value) => {
            expect(() => readTrustedProxies('1', value)).toThrow('TRUST_PROXY_ADDRESSES');
        });
});

describe('parseTrustProxyHops', () => {
    it('값이 없으면 프록시를 신뢰하지 않는다', () => {
        expect(parseTrustProxyHops(undefined)).toBe(0);
        expect(parseTrustProxyHops(' ')).toBe(0);
    });

    it('단계 수를 숫자로 반환한다', () => {
        expect(parseTrustProxyHops(' 1 ')).toBe(1);
        expect(parseTrustProxyHops('10')).toBe(10);
    });

    it.each(['true', '-1', '1.5', '1e1', 'loopback', '11', '9'.repeat(400)])(
        '잘못된 값 %s는 거부한다',
        (value) => {
            expect(() => parseTrustProxyHops(value)).toThrow('TRUST_PROXY_HOPS');
        },
    );
});
