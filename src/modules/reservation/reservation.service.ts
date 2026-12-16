import crypto from 'node:crypto';
import { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/database.js';
import { REDIS_KEYS, RESERVATION_TTL_SECONDS, redisClient } from '../../config/redis.js';
import { AppError } from '../../middleware/error-handler.js';
import { RELEASE_RESERVATION_LUA, RESERVE_STOCK_LUA } from '../../redis/reservation.scripts.js';
import { invalidateProductCache } from '../product/product.service.js';

export interface ReserveStockInput {
    userId: number;
    productId: number;
    quantity: number;
}

const evalReserve = (
    productId: number,
    userId: number,
    quantity: number,
    expiresAtMs: number,
    payload: string,
    member: string,
) =>
    redisClient.eval(RESERVE_STOCK_LUA, {
        keys: [
            REDIS_KEYS.productStock(productId),
            REDIS_KEYS.userReservation(userId, productId),
            REDIS_KEYS.reservationExpiryZSet,
        ],
        arguments: [String(quantity), String(RESERVATION_TTL_SECONDS), String(expiresAtMs), payload, member],
    }) as Promise<[number, number]>;

export const releaseRedisReservationEntry = (
    productId: number,
    userId: number,
    qty: number,
    member: string,
    token: string,
) =>
    redisClient.eval(RELEASE_RESERVATION_LUA, {
        keys: [
            REDIS_KEYS.productStock(productId),
            REDIS_KEYS.userReservation(userId, productId),
            REDIS_KEYS.reservationExpiryZSet,
        ],
        arguments: [String(qty), member, token],
    });

export const getRedisReservationRef = async (
    userId: number,
    productId: number,
): Promise<{ quantity: number; token: string; member: string } | null> => {
    if (!redisClient.isOpen) return null;
    const raw = await redisClient.get(REDIS_KEYS.userReservation(userId, productId));
    if (!raw) return null;

    try {
        const parsed = JSON.parse(raw) as { quantity?: number; token?: string };
        if (!parsed.quantity || !parsed.token) return null;
        return {
            quantity: parsed.quantity,
            token: parsed.token,
            member: `${userId}:${productId}:${parsed.quantity}:${parsed.token}`,
        };
    } catch {
        return null;
    }
};

/**
 * Restores product stock and cleans active cart items inside an open DB transaction
 * when a reservation expires or is cancelled.
 */
export const releaseReservationDbState = async (
    manager: EntityManager,
    { userId, productId, quantity }: { userId: number; productId: number; quantity: number },
): Promise<void> => {
    await manager.query(
        `UPDATE products
         SET stock = stock + $1, reserved_stock = GREATEST(reserved_stock - $1, 0), version = version + 1, updated_at = NOW()
         WHERE id = $2`,
        [quantity, productId],
    );

    await manager.query(
        `DELETE FROM cart_items ci
         USING carts c
         WHERE ci.cart_id = c.id
           AND c.user_id = $1
           AND c.status = 'ACTIVE'
           AND ci.product_id = $2
           AND ci.quantity <= $3`,
        [userId, productId, quantity],
    );

    await manager.query(
        `UPDATE cart_items ci
         SET quantity = ci.quantity - $3, updated_at = NOW()
         FROM carts c
         WHERE ci.cart_id = c.id
           AND c.user_id = $1
           AND c.status = 'ACTIVE'
           AND ci.product_id = $2
           AND ci.quantity > $3`,
        [userId, productId, quantity],
    );
};

/**
 * Reconciles expired reservations, warms Redis stock counters from PostgreSQL,
 * and restores missing Redis keys for active DB reservations on server startup.
 */
export const warmProductStockCache = async (): Promise<void> => {
    await releaseExpiredReservations();

    const rows = (await AppDataSource.query(`SELECT id, stock FROM products`)) as Array<{ id: number; stock: number }>;
    for (const row of rows) {
        await redisClient.set(REDIS_KEYS.productStock(row.id), String(row.stock), { NX: true });
    }

    const activeReservations = (await AppDataSource.query(
        `SELECT user_id AS "userId", product_id AS "productId", quantity, expires_at AS "expiresAt"
         FROM reservations
         WHERE status = 'PENDING' AND expires_at > NOW() AND user_id IS NOT NULL`,
    )) as Array<{ userId: number; productId: number; quantity: number; expiresAt: Date | string }>;

    for (const res of activeReservations) {
        const expiresAtMs = new Date(res.expiresAt).getTime();
        const ttlSeconds = Math.max(1, Math.ceil((expiresAtMs - Date.now()) / 1000));
        const resKey = REDIS_KEYS.userReservation(res.userId, res.productId);
        const existing = await redisClient.get(resKey);
        if (!existing) {
            const token = crypto.randomUUID();
            const member = `${res.userId}:${res.productId}:${res.quantity}:${token}`;
            const payload = JSON.stringify({
                userId: res.userId,
                productId: res.productId,
                quantity: res.quantity,
                token,
                expiresAt: new Date(expiresAtMs).toISOString(),
            });
            await redisClient.set(resKey, payload, { NX: true, EX: ttlSeconds });
            await redisClient.zAdd(REDIS_KEYS.reservationExpiryZSet, { score: expiresAtMs, value: member });
        }
    }
};

/**
 * Atomically reserves stock in Redis for 5 minutes, then updates PostgreSQL
 * in a transaction. Rolls back Redis if DB fails and invalidates cache after commit.
 */
export const reserveStock = async ({ userId, productId, quantity }: ReserveStockInput) => {
    if (!redisClient.isOpen) {
        throw new AppError(503, 'REDIS_UNAVAILABLE', 'Reservation service is temporarily unavailable.');
    }

    const token = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + RESERVATION_TTL_SECONDS * 1000);
    const member = `${userId}:${productId}:${quantity}:${token}`;
    const payload = JSON.stringify({ userId, productId, quantity, token, expiresAt: expiresAt.toISOString() });

    let [code, remainingStock] = await evalReserve(productId, userId, quantity, expiresAt.getTime(), payload, member);

    if (code === -1) {
        const rows = (await AppDataSource.query(`SELECT stock FROM products WHERE id = $1`, [productId])) as Array<{
            stock: number;
        }>;
        if (!rows.length) throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product ${productId} not found.`);
        await redisClient.set(REDIS_KEYS.productStock(productId), String(rows[0].stock), { NX: true });
        [code, remainingStock] = await evalReserve(productId, userId, quantity, expiresAt.getTime(), payload, member);
    }

    if (code === -2) {
        throw new AppError(409, 'OUT_OF_STOCK', 'Insufficient stock available.', { productId, remainingStock });
    }
    if (code === -3) {
        throw new AppError(409, 'RESERVATION_ALREADY_EXISTS', 'Active reservation already exists for this product.');
    }
    if (code !== 1) {
        throw new AppError(400, 'INVALID_RESERVATION_REQUEST', 'Unable to process reservation.');
    }

    try {
        const saved = await AppDataSource.transaction(async (manager) => {
            const activeInDb = (await manager.query(
                `SELECT id FROM reservations
                 WHERE user_id = $1 AND product_id = $2 AND status = 'PENDING' AND expires_at > NOW()
                 LIMIT 1`,
                [userId, productId],
            )) as Array<{ id: number }>;

            if (activeInDb.length) {
                throw new AppError(
                    409,
                    'RESERVATION_ALREADY_EXISTS',
                    'Active reservation already exists for this product.',
                );
            }

            const [updatedProducts] = (await manager.query(
                `UPDATE products
                 SET stock = stock - $1, reserved_stock = reserved_stock + $1, version = version + 1, updated_at = NOW()
                 WHERE id = $2 AND stock >= $1
                 RETURNING price`,
                [quantity, productId],
            )) as [Array<{ price: string }>, number];

            if (!updatedProducts.length) {
                throw new AppError(409, 'OUT_OF_STOCK', 'Insufficient database stock available.');
            }

            const [reservation] = (await manager.query(
                `INSERT INTO reservations (user_id, product_id, quantity, status, expires_at)
                 VALUES ($1, $2, $3, 'PENDING', $4)
                 RETURNING id, status`,
                [userId, productId, quantity, expiresAt],
            )) as Array<{ id: number; status: string }>;

            const carts = (await manager.query(
                `SELECT id FROM carts WHERE user_id = $1 AND status = 'ACTIVE' LIMIT 1`,
                [userId],
            )) as Array<{ id: number }>;

            const cartId =
                carts[0]?.id ??
                (
                    (await manager.query(`INSERT INTO carts (user_id, status) VALUES ($1, 'ACTIVE') RETURNING id`, [
                        userId,
                    ])) as Array<{ id: number }>
                )[0].id;

            await manager.query(
                `INSERT INTO cart_items (cart_id, product_id, quantity, price)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (cart_id, product_id)
                 DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity, price = EXCLUDED.price, updated_at = NOW()`,
                [cartId, productId, quantity, updatedProducts[0].price],
            );

            return { reservationId: reservation.id, status: reservation.status, cartId };
        });

        await invalidateProductCache(productId);

        return {
            ...saved,
            userId,
            productId,
            quantity,
            expiresAt: expiresAt.toISOString(),
            ttlSeconds: RESERVATION_TTL_SECONDS,
            remainingStock: Number(remainingStock),
        };
    } catch (error) {
        try {
            await releaseRedisReservationEntry(productId, userId, quantity, member, token);
        } catch (rollbackErr) {
            console.error('Failed to roll back Redis reservation after DB error:', rollbackErr);
        }
        throw error;
    }
};

/**
 * Releases expired 5-minute reservations in PostgreSQL first, then reconciles
 * Redis stock & orphan ZSET entries so crashes between stores never double-count.
 */
export const releaseExpiredReservations = async (): Promise<number> => {
    if (!AppDataSource.isInitialized) return 0;

    let releasedCount = 0;

    // 1. Authoritatively expire overdue PENDING reservations in PostgreSQL first
    const expiredDbRows = await AppDataSource.transaction(async (manager) => {
        const candidates = (await manager.query(
            `SELECT id, user_id AS "userId", product_id AS "productId", quantity
             FROM reservations
             WHERE status = 'PENDING' AND expires_at <= NOW() AND user_id IS NOT NULL
             ORDER BY id
             FOR UPDATE SKIP LOCKED
             LIMIT 100`,
        )) as Array<{ id: number; userId: number; productId: number; quantity: number }>;

        if (!candidates.length) return [];

        const ids = candidates.map((c) => c.id);
        await manager.query(
            `UPDATE reservations SET status = 'EXPIRED', updated_at = NOW() WHERE id = ANY($1::int[])`,
            [ids],
        );

        for (const row of candidates) {
            await releaseReservationDbState(manager, {
                userId: row.userId,
                productId: row.productId,
                quantity: Number(row.quantity),
            });
        }

        return candidates;
    });

    if (redisClient.isOpen) {
        for (const row of expiredDbRows) {
            const ref = await getRedisReservationRef(row.userId, row.productId);
            if (ref) {
                await releaseRedisReservationEntry(row.productId, row.userId, Number(row.quantity), ref.member, ref.token);
            }
            await invalidateProductCache(row.productId);
            releasedCount += 1;
        }

        // 2. Clean up any orphaned Redis expiry entries (e.g. crash before DB commit)
        const orphanExpired = await redisClient.zRangeByScore(REDIS_KEYS.reservationExpiryZSet, '-inf', Date.now(), {
            LIMIT: { offset: 0, count: 100 },
        });

        for (const member of orphanExpired) {
            const [u, p, q, ...rest] = member.split(':');
            const userId = Number(u);
            const productId = Number(p);
            const quantity = Number(q);
            const token = rest.join(':');
            if (!token || !Number.isInteger(userId) || !Number.isInteger(productId) || !Number.isInteger(quantity)) {
                await redisClient.zRem(REDIS_KEYS.reservationExpiryZSet, member);
                continue;
            }

            const released = Number(await releaseRedisReservationEntry(productId, userId, quantity, member, token));
            if (released === 1) {
                releasedCount += 1;
                await invalidateProductCache(productId);
            }
        }
    } else {
        releasedCount = expiredDbRows.length;
    }

    return releasedCount;
};

/**
 * Starts a background sweeper that periodically releases expired reservations.
 */
export const startReservationExpirySweeper = (intervalMs = 5000): (() => void) => {
    let running = false;
    const timer = setInterval(async () => {
        if (running) return;
        running = true;
        try {
            await releaseExpiredReservations();
        } catch (err) {
            console.error('Expiry sweeper error:', err);
        } finally {
            running = false;
        }
    }, intervalMs);

    timer.unref();
    return () => clearInterval(timer);
};
