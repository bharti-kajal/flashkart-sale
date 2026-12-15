import crypto from 'node:crypto';
import { AppDataSource } from '../../config/database.js';
import { REDIS_KEYS, RESERVATION_TTL_SECONDS, redisClient } from '../../config/redis.js';
import { AppError } from '../../middleware/error-handler.js';
import { RELEASE_RESERVATION_LUA, RESERVE_STOCK_LUA } from '../../redis/reservation.scripts.js';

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

const releaseRedis = (productId: number, userId: number, qty: number, member: string, token: string) =>
    redisClient.eval(RELEASE_RESERVATION_LUA, {
        keys: [
            REDIS_KEYS.productStock(productId),
            REDIS_KEYS.userReservation(userId, productId),
            REDIS_KEYS.reservationExpiryZSet,
        ],
        arguments: [String(qty), member, token],
    });

/**
 * Pre-warms Redis stock counters from PostgreSQL on server startup.
 */
export const warmProductStockCache = async (): Promise<void> => {
    const rows = (await AppDataSource.query(`SELECT id, stock FROM products`)) as Array<{ id: number; stock: number }>;
    for (const row of rows) {
        await redisClient.set(REDIS_KEYS.productStock(row.id), String(row.stock), { NX: true });
    }
};

/**
 * Atomically reserves stock in Redis for 5 minutes, then updates PostgreSQL
 * in a transaction using simple SQL queries. Rolls back Redis if DB fails.
 */
export const reserveStock = async ({ userId, productId, quantity }: ReserveStockInput) => {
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
                    (await manager.query(
                        `INSERT INTO carts (user_id, status) VALUES ($1, 'ACTIVE') RETURNING id`,
                        [userId],
                    )) as Array<{ id: number }>
                )[0].id;

            await manager.query(
                `INSERT INTO cart_items (cart_id, product_id, quantity, price)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (cart_id, product_id)
                 DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity, price = EXCLUDED.price, updated_at = NOW()`,
                [cartId, productId, quantity, updatedProducts[0].price],
            );

            await redisClient.del(REDIS_KEYS.productDetails(productId));
            return { reservationId: reservation.id, status: reservation.status, cartId };
        });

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
        await releaseRedis(productId, userId, quantity, member, token);
        throw error;
    }
};

/**
 * Releases expired 5-minute reservations from Redis and restores PostgreSQL stock.
 */
export const releaseExpiredReservations = async (): Promise<number> => {
    if (!redisClient.isOpen || !AppDataSource.isInitialized) return 0;

    const expired = await redisClient.zRangeByScore(REDIS_KEYS.reservationExpiryZSet, '-inf', Date.now(), {
        LIMIT: { offset: 0, count: 100 },
    });

    let releasedCount = 0;
    for (const member of expired) {
        const [u, p, q, ...rest] = member.split(':');
        const userId = Number(u);
        const productId = Number(p);
        const quantity = Number(q);
        const token = rest.join(':');

        if (!token || Number(await releaseRedis(productId, userId, quantity, member, token)) === 0) continue;
        releasedCount += 1;

        await AppDataSource.transaction(async (manager) => {
            const [rows] = (await manager.query(
                `UPDATE reservations
                 SET status = 'EXPIRED', updated_at = NOW()
                 WHERE user_id = $1 AND product_id = $2 AND status = 'PENDING' AND expires_at <= NOW()
                 RETURNING quantity`,
                [userId, productId],
            )) as [Array<{ quantity: number }>, number];

            const expiredQty = rows.reduce((sum, r) => sum + Number(r.quantity), 0);
            if (expiredQty > 0) {
                await manager.query(
                    `UPDATE products
                     SET stock = stock + $1, reserved_stock = GREATEST(reserved_stock - $1, 0), version = version + 1, updated_at = NOW()
                     WHERE id = $2`,
                    [expiredQty, productId],
                );
                await manager.query(
                    `DELETE FROM cart_items ci
                     USING carts c
                     WHERE ci.cart_id = c.id
                       AND c.user_id = $1
                       AND c.status = 'ACTIVE'
                       AND ci.product_id = $2
                       AND ci.quantity <= $3`,
                    [userId, productId, expiredQty],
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
                    [userId, productId, expiredQty],
                );
                await redisClient.del(REDIS_KEYS.productDetails(productId));
            }
        });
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
