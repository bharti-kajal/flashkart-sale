import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { buildApp } from '../../src/app.js';
import { AppDataSource } from '../../src/config/database.js';
import { redisClient } from '../../src/config/redis.js';
import { signAccessToken } from '../../src/middleware/auth.js';
import { paymentGateway } from '../../src/modules/order/payment.service.js';
import { updateProduct } from '../../src/modules/product/product.service.js';
import { releaseExpiredReservations } from '../../src/modules/reservation/reservation.service.js';
import {
    FINALIZE_RESERVATION_LUA,
    RELEASE_RESERVATION_LUA,
    RESERVE_STOCK_LUA,
} from '../../src/redis/reservation.scripts.js';

interface SimState {
    redisKv: Map<string, string>;
    redisZSet: Map<string, number>;
    product: { id: number; name: string; price: string; stock: number; reservedStock: number; soldStock: number };
    reservations: Map<
        number,
        { id: number; userId: number; productId: number; quantity: number; status: string; expiresAt: Date }
    >;
    carts: Map<number, { id: number; userId: number; status: string }>;
    cartItems: Map<string, { cartId: number; productId: number; quantity: number; price: string }>;
    orders: Map<
        number,
        {
            id: number;
            userId: number;
            reservationId: number;
            idempotencyKey: string;
            totalAmount: string;
            status: string;
            createdAt: Date;
        }
    >;
    orderItems: Map<number, { orderId: number; productId: number; quantity: number; price: string }>;
    nextReservationId: number;
    nextCartId: number;
    nextOrderId: number;
    activeTransactions: number;
    failNextReserveDb: boolean;
    failNextRedisSet: boolean;
}

const createSimulator = (initialStock = 100): SimState => {
    const state: SimState = {
        redisKv: new Map([['flashkart:product:1:stock', String(initialStock)]]),
        redisZSet: new Map(),
        product: {
            id: 1,
            name: 'FlashKart Smartphone',
            price: '999.00',
            stock: initialStock,
            reservedStock: 0,
            soldStock: 0,
        },
        reservations: new Map(),
        carts: new Map(),
        cartItems: new Map(),
        orders: new Map(),
        orderItems: new Map(),
        nextReservationId: 1,
        nextCartId: 1,
        nextOrderId: 1,
        activeTransactions: 0,
        failNextReserveDb: false,
        failNextRedisSet: false,
    };

    mock.getter(redisClient, 'isOpen', () => true);
    mock.property(AppDataSource, 'isInitialized', true);

    mock.method(redisClient, 'get', async (key: string) => state.redisKv.get(key) ?? null);
    mock.method(redisClient, 'set', async (key: string, value: string, opts?: { NX?: boolean }) => {
        if (state.failNextRedisSet) {
            state.failNextRedisSet = false;
            throw new Error('Simulated Redis failure');
        }
        if (opts?.NX && state.redisKv.has(key)) return null;
        state.redisKv.set(key, value);
        return 'OK';
    });
    mock.method(redisClient, 'del', async (key: string) => (state.redisKv.delete(key) ? 1 : 0));
    mock.method(redisClient, 'incr', async (key: string) => {
        const next = Number(state.redisKv.get(key) ?? '0') + 1;
        state.redisKv.set(key, String(next));
        return next;
    });
    mock.method(redisClient, 'zRangeByScore', async (_key: string, _min: unknown, max: number) => {
        return [...state.redisZSet.entries()].filter(([, score]) => score <= max).map(([member]) => member);
    });
    mock.method(redisClient, 'zRem', async (_key: string, member: string) => (state.redisZSet.delete(member) ? 1 : 0));

    mock.method(redisClient, 'eval', async (script: string, opts: { keys: string[]; arguments: string[] }) => {
        if (script === RESERVE_STOCK_LUA) {
            const [stockKey, resKey] = opts.keys;
            const [qtyStr, , expStr, payload, member] = opts.arguments;
            const stockVal = state.redisKv.get(stockKey);
            if (stockVal === undefined) return [-1, 0];
            if (state.redisKv.has(resKey)) return [-3, Number(stockVal)];
            const currentStock = Number(stockVal);
            const qty = Number(qtyStr);
            if (currentStock < qty) return [-2, currentStock];
            const remaining = currentStock - qty;
            state.redisKv.set(stockKey, String(remaining));
            state.redisKv.set(resKey, payload);
            state.redisZSet.set(member, Number(expStr));
            return [1, remaining];
        }

        if (script === RELEASE_RESERVATION_LUA) {
            const [stockKey, resKey] = opts.keys;
            const [qtyStr, member, token] = opts.arguments;
            if (!state.redisZSet.delete(member)) return 0;
            const active = state.redisKv.get(resKey);
            if (active && active.includes(token)) state.redisKv.delete(resKey);
            if (state.redisKv.has(stockKey)) {
                state.redisKv.set(stockKey, String(Number(state.redisKv.get(stockKey)) + Number(qtyStr)));
            }
            return 1;
        }

        if (script === FINALIZE_RESERVATION_LUA) {
            const [resKey] = opts.keys;
            const [member, token] = opts.arguments;
            const active = state.redisKv.get(resKey);
            if (active && active.includes(token)) state.redisKv.delete(resKey);
            return state.redisZSet.delete(member) ? 1 : 0;
        }

        // RELEASE_LOCK_LUA
        const [lockKey] = opts.keys;
        const [lockToken] = opts.arguments;
        if (state.redisKv.get(lockKey) === lockToken) {
            state.redisKv.delete(lockKey);
            return 1;
        }
        return 0;
    });

    const runQuery = async (sql: string, params: unknown[] = []): Promise<unknown> => {
        if (sql.includes('SELECT stock FROM products')) {
            return [{ stock: state.product.stock }];
        }
        if (sql.includes('SELECT id, stock FROM products')) {
            return [{ id: state.product.id, stock: state.product.stock }];
        }
        if (sql.includes('SELECT id, price FROM products')) {
            return [{ id: state.product.id, price: state.product.price }];
        }
        if (sql.includes('SELECT id FROM products WHERE id')) {
            return [{ id: state.product.id }];
        }
        if (sql.includes('UPDATE products') && sql.includes('SET stock = stock - $1')) {
            if (state.failNextReserveDb) {
                state.failNextReserveDb = false;
                throw new Error('Simulated DB failure');
            }
            const qty = Number(params[0]);
            if (state.product.stock < qty) return [[], 0];
            state.product.stock -= qty;
            state.product.reservedStock += qty;
            return [[{ price: state.product.price }], 1];
        }
        if (sql.includes('UPDATE products') && sql.includes('SET stock = stock + $1')) {
            const qty = Number(params[0]);
            state.product.stock += qty;
            state.product.reservedStock = Math.max(0, state.product.reservedStock - qty);
            return [[], 1];
        }
        if (sql.includes('UPDATE products') && sql.includes('sold_stock = sold_stock + $1')) {
            const qty = Number(params[0]);
            state.product.reservedStock = Math.max(0, state.product.reservedStock - qty);
            state.product.soldStock += qty;
            return [[], 1];
        }
        if (sql.includes('UPDATE products SET')) {
            const newStock = Number(params[0]);
            state.product.stock = newStock;
            return [
                [
                    {
                        id: state.product.id,
                        name: state.product.name,
                        price: state.product.price,
                        availableStock: state.product.stock,
                        reservedStock: state.product.reservedStock,
                        soldStock: state.product.soldStock,
                    },
                ],
                1,
            ];
        }
        if (sql.includes('SELECT id FROM reservations') && sql.includes('expires_at > NOW()')) {
            const userId = Number(params[0]);
            const productId = Number(params[1]);
            return [...state.reservations.values()]
                .filter(
                    (r) =>
                        r.userId === userId &&
                        r.productId === productId &&
                        r.status === 'PENDING' &&
                        r.expiresAt.getTime() > Date.now(),
                )
                .map((r) => ({ id: r.id }));
        }
        if (sql.includes('SELECT id, user_id, product_id, quantity, status, expires_at') && sql.includes('FROM reservations')) {
            const r = state.reservations.get(Number(params[0]));
            return r
                ? [
                      {
                          id: r.id,
                          user_id: r.userId,
                          product_id: r.productId,
                          quantity: r.quantity,
                          status: r.status,
                          expires_at: r.expiresAt,
                      },
                  ]
                : [];
        }
        if (sql.includes('SELECT status FROM reservations WHERE id = $1')) {
            const r = state.reservations.get(Number(params[0]));
            return r ? [{ status: r.status }] : [];
        }
        if (sql.includes('SELECT id, user_id AS "userId", product_id AS "productId", quantity') && sql.includes('expires_at <= NOW()')) {
            return [...state.reservations.values()]
                .filter((r) => r.status === 'PENDING' && r.expiresAt.getTime() <= Date.now())
                .map((r) => ({ id: r.id, userId: r.userId, productId: r.productId, quantity: r.quantity }));
        }
        if (sql.includes('INSERT INTO reservations')) {
            const id = state.nextReservationId++;
            state.reservations.set(id, {
                id,
                userId: Number(params[0]),
                productId: Number(params[1]),
                quantity: Number(params[2]),
                status: 'PENDING',
                expiresAt: params[3] as Date,
            });
            return [{ id, status: 'PENDING' }];
        }
        if (sql.includes('UPDATE reservations SET status = \'EXPIRED\'') && sql.includes('ANY($1::int[])')) {
            for (const id of params[0] as number[]) {
                const r = state.reservations.get(id);
                if (r) r.status = 'EXPIRED';
            }
            return [];
        }
        if (sql.includes('UPDATE reservations') && sql.includes('RETURNING product_id, quantity')) {
            const [targetStatus, resId, userId] = params as [string, number, number];
            const r = state.reservations.get(resId);
            if (!r || r.userId !== userId || r.status !== 'PENDING') return [[], 0];
            r.status = targetStatus;
            return [[{ product_id: r.productId, quantity: r.quantity }], 1];
        }
        if (sql.includes('UPDATE reservations SET status = \'CONFIRMED\'')) {
            const r = state.reservations.get(Number(params[0]));
            if (r) r.status = 'CONFIRMED';
            return [];
        }
        if (sql.includes('SELECT id FROM carts')) {
            const userId = Number(params[0]);
            const found = [...state.carts.values()].find((c) => c.userId === userId && c.status === 'ACTIVE');
            return found ? [{ id: found.id }] : [];
        }
        if (sql.includes('INSERT INTO carts')) {
            const id = state.nextCartId++;
            state.carts.set(id, { id, userId: Number(params[0]), status: 'ACTIVE' });
            return [{ id }];
        }
        if (sql.includes('INSERT INTO cart_items')) {
            const [cartId, productId, qty, price] = params as [number, number, number, string];
            const key = `${cartId}:${productId}`;
            const prev = state.cartItems.get(key);
            state.cartItems.set(key, {
                cartId,
                productId,
                quantity: (prev?.quantity ?? 0) + qty,
                price,
            });
            return [];
        }
        if (sql.includes('FROM orders o')) {
            const [userId, idemKey] = params as [number, string];
            const order = [...state.orders.values()].find(
                (o) => o.userId === userId && o.idempotencyKey === idemKey,
            );
            if (!order) return [];
            const item = state.orderItems.get(order.id)!;
            return [
                {
                    orderId: order.id,
                    reservationId: order.reservationId,
                    userId: order.userId,
                    productId: item.productId,
                    quantity: item.quantity,
                    unitPrice: item.price,
                    totalAmount: order.totalAmount,
                    status: order.status,
                    idempotencyKey: order.idempotencyKey,
                    createdAt: order.createdAt,
                },
            ];
        }
        if (sql.includes('INSERT INTO orders')) {
            const [userId, reservationId, idempotencyKey, totalAmount] = params as [number, number, string, string];
            const dup = [...state.orders.values()].find(
                (o) => o.userId === userId && o.idempotencyKey === idempotencyKey,
            );
            if (dup) {
                const err = new Error('duplicate key') as Error & { code?: string };
                err.code = '23505';
                throw err;
            }
            const id = state.nextOrderId++;
            const createdAt = new Date();
            state.orders.set(id, {
                id,
                userId,
                reservationId,
                idempotencyKey,
                totalAmount,
                status: 'PENDING',
                createdAt,
            });
            return [{ id, created_at: createdAt }];
        }
        if (sql.includes('INSERT INTO order_items')) {
            const [orderId, productId, quantity, price] = params as [number, number, number, string];
            state.orderItems.set(orderId, { orderId, productId, quantity, price });
            return [];
        }
        if (sql.includes('UPDATE orders SET status = \'CONFIRMED\'')) {
            const o = state.orders.get(Number(params[0]));
            if (o) o.status = 'CONFIRMED';
            return [];
        }
        if (sql.includes('UPDATE orders SET status = \'FAILED\'')) {
            const o = state.orders.get(Number(params[0]));
            if (o && o.status === 'PENDING') o.status = 'FAILED';
            return [];
        }
        return [];
    };

    mock.method(AppDataSource, 'query', runQuery);
    mock.method(AppDataSource, 'transaction', async (cb: (m: { query: typeof runQuery }) => Promise<unknown>) => {
        const snapshot = {
            product: { ...state.product },
            reservations: new Map([...state.reservations.entries()].map(([k, v]) => [k, { ...v }])),
            orders: new Map([...state.orders.entries()].map(([k, v]) => [k, { ...v }])),
            orderItems: new Map([...state.orderItems.entries()].map(([k, v]) => [k, { ...v }])),
        };
        state.activeTransactions += 1;
        try {
            return await cb({ query: runQuery });
        } catch (err) {
            state.product = snapshot.product;
            state.reservations = snapshot.reservations;
            state.orders = snapshot.orders;
            state.orderItems = snapshot.orderItems;
            throw err;
        } finally {
            state.activeTransactions -= 1;
        }
    });

    return state;
};

describe('FlashKart Concurrency, Consistency & Checkout Saga', () => {
    let sim: SimState;

    beforeEach(() => {
        sim = createSimulator(100);
    });

    afterEach(() => {
        mock.restoreAll();
    });

    it('handles 200 concurrent reservations for 100 units without overselling', async () => {
        const app = await buildApp({ logger: false, enableRateLimit: false, enableSwagger: false });
        try {
            const responses = await Promise.all(
                Array.from({ length: 200 }, (_, idx) => {
                    const token = signAccessToken({ id: idx + 1, email: `u${idx + 1}@flashkart.test` });
                    return app.inject({
                        method: 'POST',
                        url: '/cart/reserve',
                        headers: { authorization: `Bearer ${token}` },
                        payload: { productId: 1, quantity: 1 },
                    });
                }),
            );

            const reserved = responses.filter((r) => r.statusCode === 201);
            const rejected = responses.filter((r) => r.statusCode === 409);

            assert.equal(reserved.length, 100);
            assert.equal(rejected.length, 100);
            assert.equal(sim.product.stock, 0);
            assert.equal(sim.product.reservedStock, 100);
            assert.equal(sim.redisKv.get('flashkart:product:1:stock'), '0');
        } finally {
            await app.close();
        }
    });

    it('prevents duplicate active reservation for the same user and product', async () => {
        const app = await buildApp({ logger: false, enableRateLimit: false, enableSwagger: false });
        const token = signAccessToken({ id: 10, email: 'u10@flashkart.test' });
        try {
            const first = await app.inject({
                method: 'POST',
                url: '/cart/reserve',
                headers: { authorization: `Bearer ${token}` },
                payload: { productId: 1, quantity: 2 },
            });
            assert.equal(first.statusCode, 201);

            const second = await app.inject({
                method: 'POST',
                url: '/cart/reserve',
                headers: { authorization: `Bearer ${token}` },
                payload: { productId: 1, quantity: 1 },
            });
            assert.equal(second.statusCode, 409);
            assert.equal(second.json().error.code, 'RESERVATION_ALREADY_EXISTS');
        } finally {
            await app.close();
        }
    });

    it('rolls back Redis stock if PostgreSQL fails during reservation', async () => {
        const app = await buildApp({ logger: false, enableRateLimit: false, enableSwagger: false });
        const token = signAccessToken({ id: 11, email: 'u11@flashkart.test' });
        sim.failNextReserveDb = true;

        try {
            const res = await app.inject({
                method: 'POST',
                url: '/cart/reserve',
                headers: { authorization: `Bearer ${token}` },
                payload: { productId: 1, quantity: 3 },
            });
            assert.equal(res.statusCode, 500);
            assert.equal(sim.redisKv.get('flashkart:product:1:stock'), '100');
            assert.equal(sim.redisKv.has('flashkart:reservation:user:11:product:1'), false);
            assert.equal(sim.product.stock, 100);
        } finally {
            await app.close();
        }
    });

    it('executes payment outside DB transactions and supports idempotent duplicate checkout', async () => {
        const app = await buildApp({ logger: false, enableRateLimit: false, enableSwagger: false });
        const token = signAccessToken({ id: 20, email: 'u20@flashkart.test' });
        let paymentCalls = 0;
        let txActiveDuringPayment = -1;

        mock.method(paymentGateway, 'charge', async () => {
            paymentCalls += 1;
            txActiveDuringPayment = sim.activeTransactions;
            await new Promise((resolve) => setTimeout(resolve, 20));
            return { transactionId: 'pay_test_1', status: 'SUCCEEDED' as const };
        });

        try {
            const reserve = await app.inject({
                method: 'POST',
                url: '/cart/reserve',
                headers: { authorization: `Bearer ${token}` },
                payload: { productId: 1, quantity: 2 },
            });
            assert.equal(reserve.statusCode, 201);
            const reservationId = reserve.json().data.reservationId;

            const [c1, c2] = await Promise.all([
                app.inject({
                    method: 'POST',
                    url: '/order/checkout',
                    headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'idem-race-1' },
                    payload: { reservationId },
                }),
                app.inject({
                    method: 'POST',
                    url: '/order/checkout',
                    headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'idem-race-1' },
                    payload: { reservationId },
                }),
            ]);

            const statuses = [c1.statusCode, c2.statusCode].sort();
            assert.deepEqual(statuses, [201, 409]);

            const replay = await app.inject({
                method: 'POST',
                url: '/order/checkout',
                headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'idem-race-1' },
                payload: { reservationId },
            });
            assert.equal(replay.statusCode, 200);
            assert.equal(replay.json().idempotentReplay, true);
            assert.equal(paymentCalls, 1);
            assert.equal(txActiveDuringPayment, 0);
            assert.equal(sim.product.soldStock, 2);
            assert.equal(sim.product.reservedStock, 0);
        } finally {
            await app.close();
        }
    });

    it('marks order FAILED and restores DB & Redis stock when payment fails', async () => {
        const app = await buildApp({ logger: false, enableRateLimit: false, enableSwagger: false });
        const token = signAccessToken({ id: 30, email: 'u30@flashkart.test' });

        try {
            const reserve = await app.inject({
                method: 'POST',
                url: '/cart/reserve',
                headers: { authorization: `Bearer ${token}` },
                payload: { productId: 1, quantity: 4 },
            });
            const reservationId = reserve.json().data.reservationId;
            assert.equal(sim.product.stock, 96);
            assert.equal(sim.redisKv.get('flashkart:product:1:stock'), '96');

            const checkout = await app.inject({
                method: 'POST',
                url: '/order/checkout',
                headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'idem-fail-1' },
                payload: { reservationId, simulatePaymentFailure: true },
            });

            assert.equal(checkout.statusCode, 402);
            assert.equal(sim.product.stock, 100);
            assert.equal(sim.product.reservedStock, 0);
            assert.equal(sim.redisKv.get('flashkart:product:1:stock'), '100');
            assert.equal(sim.reservations.get(reservationId)?.status, 'CANCELLED');
            assert.equal(sim.orders.get(1)?.status, 'FAILED');

            // Replaying the failed idempotency key does not falsely report CONFIRMED
            const retrySameKey = await app.inject({
                method: 'POST',
                url: '/order/checkout',
                headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'idem-fail-1' },
                payload: { reservationId },
            });
            assert.equal(retrySameKey.statusCode, 409);
            assert.equal(retrySameKey.json().error.code, 'ORDER_ALREADY_FAILED');
        } finally {
            await app.close();
        }
    });

    it('rolls back PostgreSQL stock update if Redis sync fails', async () => {
        // First set fails? Note lock acquisition uses set(NX) first, then productStock set second.
        // Fail on the productStock sync inside the transaction:
        const origSet = redisClient.set.bind(redisClient);
        let callNum = 0;
        mock.method(redisClient, 'set', async (key: string, value: string, opts?: { NX?: boolean }) => {
            callNum += 1;
            if (callNum === 2) throw new Error('Simulated Redis write error');
            return origSet(key, value, opts);
        });

        await assert.rejects(() => updateProduct(1, { stock: 42 }), /Simulated Redis write error/);
        assert.equal(sim.product.stock, 100);
        assert.equal(sim.redisKv.get('flashkart:product:1:stock'), '100');
    });

    it('releases expired DB reservations and orphan Redis entries without double-counting', async () => {
        sim.product.stock = 95;
        sim.product.reservedStock = 5;
        sim.redisKv.set('flashkart:product:1:stock', '94');
        const past = new Date(Date.now() - 10_000);
        sim.reservations.set(1, {
            id: 1,
            userId: 50,
            productId: 1,
            quantity: 5,
            status: 'PENDING',
            expiresAt: past,
        });
        sim.redisKv.set(
            'flashkart:reservation:user:50:product:1',
            JSON.stringify({ quantity: 5, token: 'tok-50' }),
        );
        sim.redisZSet.set('50:1:5:tok-50', past.getTime());
        // Orphan Redis entry from simulated crash before DB commit (1 unit)
        sim.redisZSet.set('51:1:1:tok-orphan', past.getTime());

        const count = await releaseExpiredReservations();
        assert.equal(count, 2);
        assert.equal(sim.reservations.get(1)?.status, 'EXPIRED');
        assert.equal(sim.product.stock, 100);
        assert.equal(sim.product.reservedStock, 0);
        assert.equal(sim.redisKv.get('flashkart:product:1:stock'), '100');
        assert.equal(sim.redisZSet.size, 0);
    });
});
