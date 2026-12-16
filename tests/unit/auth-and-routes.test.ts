import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { buildApp } from '../../src/app.js';
import { AppDataSource } from '../../src/config/database.js';
import { redisClient } from '../../src/config/redis.js';
import { signAccessToken, verifyAccessToken } from '../../src/middleware/auth.js';

describe('Authentication & Route Security', () => {
    afterEach(() => {
        mock.restoreAll();
    });

    it('signs and verifies JWT access tokens and rejects tampered tokens', () => {
        const token = signAccessToken({ id: 42, email: 'buyer@flashkart.test' });
        const decoded = verifyAccessToken(token);
        assert.deepEqual(decoded, { id: 42, email: 'buyer@flashkart.test' });

        assert.throws(() => verifyAccessToken(`${token}tampered`), {
            name: 'AppError',
        });
    });

    it('rejects unauthenticated requests to protected endpoints with 401', async () => {
        const app = await buildApp({ logger: false, enableRateLimit: false, enableSwagger: false });
        try {
            const reserveRes = await app.inject({
                method: 'POST',
                url: '/cart/reserve',
                payload: { productId: 1, quantity: 1 },
            });
            assert.equal(reserveRes.statusCode, 401);

            const checkoutRes = await app.inject({
                method: 'POST',
                url: '/order/checkout',
                headers: { 'idempotency-key': 'k1' },
                payload: { reservationId: 1 },
            });
            assert.equal(checkoutRes.statusCode, 401);

            const updateRes = await app.inject({
                method: 'PATCH',
                url: '/products/1',
                payload: { stock: 50 },
            });
            assert.equal(updateRes.statusCode, 401);
        } finally {
            await app.close();
        }
    });

    it('derives userId strictly from JWT and ignores spoofed userId in request body', async () => {
        const app = await buildApp({ logger: false, enableRateLimit: false, enableSwagger: false });
        const token = signAccessToken({ id: 7, email: 'realuser@flashkart.test' });

        mock.getter(redisClient, 'isOpen', () => true);
        mock.method(redisClient, 'eval', async () => [1, 9]);
        mock.method(redisClient, 'del', async () => 1);
        mock.method(redisClient, 'incr', async () => 2);

        let insertedUserId: unknown;
        mock.method(AppDataSource, 'transaction', async (cb: (m: { query: Function }) => Promise<unknown>) => {
            const fakeManager = {
                query: async (sql: string, params?: unknown[]) => {
                    if (sql.includes('SELECT id FROM reservations')) return [];
                    if (sql.includes('UPDATE products')) return [[{ price: '999.00' }], 1];
                    if (sql.includes('INSERT INTO reservations')) {
                        insertedUserId = params?.[0];
                        return [{ id: 101, status: 'PENDING' }];
                    }
                    if (sql.includes('SELECT id FROM carts')) return [{ id: 55 }];
                    return [];
                },
            };
            return cb(fakeManager);
        });

        try {
            const res = await app.inject({
                method: 'POST',
                url: '/cart/reserve',
                headers: { authorization: `Bearer ${token}` },
                payload: { userId: 999, productId: 1, quantity: 1 },
            });

            assert.equal(res.statusCode, 201);
            const body = res.json();
            assert.equal(insertedUserId, 7);
            assert.equal(body.data.userId, 7);
        } finally {
            await app.close();
        }
    });

    it('requires Idempotency-Key on /order/checkout', async () => {
        const app = await buildApp({ logger: false, enableRateLimit: false, enableSwagger: false });
        const token = signAccessToken({ id: 7, email: 'realuser@flashkart.test' });

        try {
            const res = await app.inject({
                method: 'POST',
                url: '/order/checkout',
                headers: { authorization: `Bearer ${token}` },
                payload: { reservationId: 1 },
            });

            assert.equal(res.statusCode, 400);
            assert.equal(res.json().error.code, 'MISSING_IDEMPOTENCY_KEY');
        } finally {
            await app.close();
        }
    });
});
