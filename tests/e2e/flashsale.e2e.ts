import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';
import { AppDataSource } from '../../src/config/database.js';
import { connectRedis, disconnectRedis, REDIS_KEYS, redisClient } from '../../src/config/redis.js';
import { startReservationExpirySweeper, warmProductStockCache } from '../../src/modules/reservation/reservation.service.js';

const CONCURRENT_USERS = 200;

const main = async (): Promise<void> => {
    await AppDataSource.initialize();
    await AppDataSource.runMigrations();
    await connectRedis();

    const runId = Date.now();
    const initialStock = 25;

    // Create an isolated test product so existing catalog data is untouched
    const [testProduct] = (await AppDataSource.query(
        `INSERT INTO products (name, description, price, stock, reserved_stock, sold_stock, version)
         VALUES ($1, 'E2E concurrency test product', 499.00, $2, 0, 0, 1)
         RETURNING id`,
        [`E2E Flash Product ${runId}`, initialStock],
    )) as Array<{ id: number }>;

    const productId = testProduct.id;
    await warmProductStockCache();
    const stopSweeper = startReservationExpirySweeper(5000);
    const app = await buildApp({ logger: false, enableRateLimit: false, enableSwagger: false });

    const createdUserIds: number[] = [];

    try {
        // 1. Health check
        const health = await app.inject({ method: 'GET', url: '/health' });
        assert.equal(health.statusCode, 200);
        console.log('1. /health OK');

        // 2. Register 200 users and collect JWTs
        const tokens = await Promise.all(
            Array.from({ length: CONCURRENT_USERS }, async (_, i) => {
                const res = await app.inject({
                    method: 'POST',
                    url: '/auth/register',
                    payload: {
                        name: `E2E User ${i + 1}`,
                        email: `e2e-${runId}-${i + 1}@flashkart.test`,
                        password: 'Password123!',
                    },
                });
                assert.equal(res.statusCode, 201);
                const data = res.json().data;
                createdUserIds.push(data.user.id);
                return data.token as string;
            }),
        );
        console.log(`2. Registered ${tokens.length} authenticated test users`);

        // 3. Fire 200 concurrent reservations against 25 units
        const reserveResults = await Promise.all(
            tokens.map((token) =>
                app.inject({
                    method: 'POST',
                    url: '/cart/reserve',
                    headers: { authorization: `Bearer ${token}` },
                    payload: { productId, quantity: 1 },
                }),
            ),
        );

        const winners = reserveResults.filter((r) => r.statusCode === 201);
        const rejected = reserveResults.filter((r) => r.statusCode === 409);

        assert.equal(winners.length, initialStock, `Expected ${initialStock} winners, got ${winners.length}`);
        assert.equal(rejected.length, CONCURRENT_USERS - initialStock);
        console.log(`3. Concurrency test passed: ${winners.length} reserved (201), ${rejected.length} rejected (409)`);

        // 4. Checkout winner #1 + idempotency replay
        const winner1Token = tokens[reserveResults.indexOf(winners[0])];
        const reservation1Id = winners[0].json().data.reservationId;
        const idempotencyKey = `e2e-idem-${runId}-1`;

        const checkout1 = await app.inject({
            method: 'POST',
            url: '/order/checkout',
            headers: { authorization: `Bearer ${winner1Token}`, 'idempotency-key': idempotencyKey },
            payload: { reservationId: reservation1Id },
        });
        assert.equal(checkout1.statusCode, 201);
        assert.equal(checkout1.json().idempotentReplay, false);

        const replay = await app.inject({
            method: 'POST',
            url: '/order/checkout',
            headers: { authorization: `Bearer ${winner1Token}`, 'idempotency-key': idempotencyKey },
            payload: { reservationId: reservation1Id },
        });
        assert.equal(replay.statusCode, 200);
        assert.equal(replay.json().idempotentReplay, true);
        assert.equal(replay.json().data.orderId, checkout1.json().data.orderId);
        console.log('4. Checkout + idempotency replay passed');

        // 5. Simulate payment failure on winner #2 -> verify stock restored
        const winner2Token = tokens[reserveResults.indexOf(winners[1])];
        const reservation2Id = winners[1].json().data.reservationId;

        const failed = await app.inject({
            method: 'POST',
            url: '/order/checkout',
            headers: { authorization: `Bearer ${winner2Token}`, 'idempotency-key': `e2e-idem-${runId}-2` },
            payload: { reservationId: reservation2Id, simulatePaymentFailure: true },
        });
        assert.equal(failed.statusCode, 402);

        const productAfter = await app.inject({ method: 'GET', url: `/products/${productId}` });
        assert.equal(productAfter.json().data.availableStock, 1);
        console.log('5. Payment failure rollback passed (availableStock restored to 1)');
    } finally {
        stopSweeper();
        await app.close();

        // Cleanup E2E test rows & Redis keys
        if (createdUserIds.length) {
            await AppDataSource.query(`DELETE FROM order_items WHERE product_id = $1`, [productId]);
            await AppDataSource.query(`DELETE FROM orders WHERE user_id = ANY($1::int[])`, [createdUserIds]);
            await AppDataSource.query(`DELETE FROM cart_items WHERE product_id = $1`, [productId]);
            await AppDataSource.query(`DELETE FROM carts WHERE user_id = ANY($1::int[])`, [createdUserIds]);
            await AppDataSource.query(`DELETE FROM reservations WHERE product_id = $1`, [productId]);
            await AppDataSource.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [createdUserIds]);
        }
        await AppDataSource.query(`DELETE FROM products WHERE id = $1`, [productId]);

        if (redisClient.isOpen) {
            await redisClient.del(REDIS_KEYS.productStock(productId));
            await redisClient.del(REDIS_KEYS.productDetails(productId));
        }

        await disconnectRedis();
        if (AppDataSource.isInitialized) await AppDataSource.destroy();
    }
};

main().catch((err) => {
    console.error('E2E test failed:', err);
    process.exit(1);
});
