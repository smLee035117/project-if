import type { ConfigService } from '@nestjs/config';
import { beforeEach, expect, it, vi } from 'vitest';

const { connection, pool } = vi.hoisted(() => {
    const connection = {
        beginTransaction: vi.fn(),
        execute: vi.fn(),
        commit: vi.fn(),
        rollback: vi.fn(),
        release: vi.fn(),
        destroy: vi.fn(),
    };

    return { connection, pool: { getConnection: vi.fn() } };
});

vi.mock('mysql2/promise', () => ({ createPool: () => pool }));

import { DatabaseService } from './database.service.js';

const service = new DatabaseService(
    { getOrThrow: () => '1' } as unknown as ConfigService,
);

function mysqlError(code: string): Error {
    return Object.assign(new Error(code), { code });
}

beforeEach(() => {
    vi.resetAllMocks();
    pool.getConnection.mockResolvedValue(connection);
    connection.execute.mockResolvedValue([{ insertId: 7 }]);
});

it('교착이면 롤백하고 트랜잭션 전체를 다시 실행한다', async () => {
    connection.execute
        .mockResolvedValueOnce([{ insertId: 6 }])
        .mockRejectedValueOnce(mysqlError('ER_LOCK_DEADLOCK'));

    expect(await service.createGuestWithSession('hash')).toBe(7);

    expect(connection.beginTransaction).toHaveBeenCalledTimes(2);
    expect(connection.rollback).toHaveBeenCalledOnce();
    expect(connection.commit).toHaveBeenCalledOnce();
    expect(connection.release).toHaveBeenCalledTimes(2);
    // 두 번째 시도의 세션은 롤백된 사용자가 아니라 새 사용자를 가리킵니다.
    expect(connection.execute.mock.calls.at(-1)?.[1]).toEqual(['hash', 7, 7]);
});

it('교착이 계속되면 세 번까지만 시도하고 오류를 전달한다', async () => {
    connection.execute.mockRejectedValue(mysqlError('ER_LOCK_DEADLOCK'));

    await expect(service.createGuestWithSession('hash'))
        .rejects.toThrow('ER_LOCK_DEADLOCK');

    expect(connection.rollback).toHaveBeenCalledTimes(3);
    expect(connection.release).toHaveBeenCalledTimes(3);
    expect(connection.commit).not.toHaveBeenCalled();
});

it.each(['ER_DUP_ENTRY', 'ER_LOCK_WAIT_TIMEOUT', 'PROTOCOL_CONNECTION_LOST'])(
    '교착이 아닌 %s는 다시 시도하지 않는다',
    async (code) => {
        connection.execute.mockRejectedValue(mysqlError(code));

        await expect(service.createGuestWithSession('hash'))
            .rejects.toThrow(code);

        expect(connection.rollback).toHaveBeenCalledOnce();
        expect(connection.release).toHaveBeenCalledOnce();
    },
);

it('롤백에 실패하면 연결을 버리고 원래 오류를 전달한다', async () => {
    connection.execute.mockRejectedValue(mysqlError('ER_DUP_ENTRY'));
    connection.rollback.mockRejectedValue(new Error('연결 끊김'));

    await expect(service.createGuestWithSession('hash'))
        .rejects.toThrow('ER_DUP_ENTRY');

    expect(connection.destroy).toHaveBeenCalledOnce();
    expect(connection.release).not.toHaveBeenCalled();
});
