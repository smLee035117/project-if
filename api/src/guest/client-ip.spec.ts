import { describe, expect, it } from 'vitest';

import { parseTrustProxyHops, toClientIpKey } from './client-ip.js';

describe('toClientIpKey', () => {
    it.each([
        ['203.0.113.7', '203.0.113.7'],
        ['::ffff:203.0.113.7', '203.0.113.7'],
        ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
        ['2001:0DB8:0001:0002::9', '2001:db8:1:2::/64'],
        ['2001:db8::1', '2001:db8:0:0::/64'],
        ['fe80::1%eth0', 'fe80:0:0:0::/64'],
        ['::1', '0:0:0:0::/64'],
        ['unknown', 'unknown'],
    ])('%s를 %s로 묶는다', (ip, expected) => {
        expect(toClientIpKey(ip)).toBe(expected);
    });
});

describe('parseTrustProxyHops', () => {
    it('값이 없으면 프록시를 신뢰하지 않는다', () => {
        expect(parseTrustProxyHops(undefined)).toBe(0);
        expect(parseTrustProxyHops('')).toBe(0);
    });

    it('단계 수를 숫자로 반환한다', () => {
        expect(parseTrustProxyHops('1')).toBe(1);
    });

    it.each(['true', '-1', '1.5', 'loopback'])(
        '잘못된 값 %s는 거부한다',
        (value) => {
            expect(() => parseTrustProxyHops(value)).toThrow('TRUST_PROXY_HOPS');
        },
    );
});
