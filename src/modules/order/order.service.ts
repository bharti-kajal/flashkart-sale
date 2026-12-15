import { AppDataSource } from '../../config/database.js';
import { REDIS_KEYS, redisClient } from '../../config/redis.js';
import { AppError } from '../../middleware/error-handler.js';
import { FINALIZE_RESERVATION_LUA, RELEASE_RESERVATION_LUA } from '../../redis/reservation.scripts.js';

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

export interface CheckoutInput {
    userId: number;
    reservationId: number;
    idempotencyKey: string;
    simulatePaymentFailure?: boolean;
}

interface OrderResponseData {
    orderId: number;
    reservationId: number;
    userId: number;
    productId: number;
    quantity: number;
    unitPrice: string;
    totalAmount: string;
    status: string;
    idempotencyKey: string;
    createdAt: string;
}

const getRedisReservationRef = async (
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

const finalizeRedisReservation = async (userId: number, productId: number): Promise<void> => {
    if (!redisClient.isOpen) return;
    const ref = await getRedisReservationRef(userId, productId);
    if (ref) {
        await redisClient.eval(FINALIZE_RESERVATION_LUA, {
            keys: [REDIS_KEYS.userReservation(userId, productId), REDIS_KEYS.reservationExpiryZSet],
            arguments: [ref.member, ref.token],
        });
    }
    await redisClient.del(REDIS_KEYS.productDetails(productId));
};

const releaseReservationInDbAndRedis = async (
    reservationId: number,
    userId: number,
    targetStatus: 'CANCELLED' | 'EXPIRED',
): Promise<void> => {
    let productId: number | null = null;
    let quantity = 0;

    await AppDataSource.transaction(async (manager) => {
        const [updated] = (await manager.query(
            `UPDATE reservations
             SET status = $1, updated_at = NOW()
             WHERE id = $2 AND user_id = $3 AND status = 'PENDING'
             RETURNING product_id, quantity`,
            [targetStatus, reservationId, userId],
        )) as [Array<{ product_id: number; quantity: number }>, number];

        if (!updated.length) return;

        productId = updated[0].product_id;
        quantity = Number(updated[0].quantity);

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
    });

    if (productId !== null && redisClient.isOpen) {
        const ref = await getRedisReservationRef(userId, productId);
        if (ref) {
            await redisClient.eval(RELEASE_RESERVATION_LUA, {
                keys: [
                    REDIS_KEYS.productStock(productId),
                    REDIS_KEYS.userReservation(userId, productId),
                    REDIS_KEYS.reservationExpiryZSet,
                ],
                arguments: [String(quantity), ref.member, ref.token],
            });
        }
        await redisClient.del(REDIS_KEYS.productDetails(productId));
    }
};

const findExistingOrderByIdempotency = async (
    userId: number,
    idempotencyKey: string,
): Promise<OrderResponseData | null> => {
    if (redisClient.isOpen) {
        const cached = await redisClient.get(REDIS_KEYS.checkoutIdempotency(userId, idempotencyKey));
        if (cached) return JSON.parse(cached) as OrderResponseData;
    }

    const rows = (await AppDataSource.query(
        `SELECT o.id AS "orderId",
                o.reservation_id AS "reservationId",
                o.user_id AS "userId",
                oi.product_id AS "productId",
                oi.quantity AS "quantity",
                oi.price AS "unitPrice",
                o.total_amount AS "totalAmount",
                o.status AS "status",
                o.idempotency_key AS "idempotencyKey",
                o.created_at AS "createdAt"
         FROM orders o
         JOIN order_items oi ON oi.order_id = o.id
         WHERE o.user_id = $1 AND o.idempotency_key = $2
         LIMIT 1`,
        [userId, idempotencyKey],
    )) as Array<OrderResponseData & { createdAt: Date | string }>;

    if (!rows.length) return null;

    const existing: OrderResponseData = {
        ...rows[0],
        createdAt: new Date(rows[0].createdAt).toISOString(),
    };

    if (redisClient.isOpen) {
        await redisClient.set(
            REDIS_KEYS.checkoutIdempotency(userId, idempotencyKey),
            JSON.stringify(existing),
            { EX: IDEMPOTENCY_TTL_SECONDS },
        );
    }

    return existing;
};

/**
 * Validates a 5-minute reservation, converts it into a confirmed order inside a
 * PostgreSQL transaction, enforces idempotency, and releases the reservation on failure.
 */
export const checkoutOrder = async ({
    userId,
    reservationId,
    idempotencyKey,
    simulatePaymentFailure = false,
}: CheckoutInput): Promise<{ idempotentReplay: boolean; data: OrderResponseData }> => {
    const existingBefore = await findExistingOrderByIdempotency(userId, idempotencyKey);
    if (existingBefore) {
        return { idempotentReplay: true, data: existingBefore };
    }

    const lockKey = REDIS_KEYS.checkoutLock(userId, idempotencyKey);
    const lockAcquired = redisClient.isOpen
        ? await redisClient.set(lockKey, '1', { NX: true, EX: 30 })
        : 'OK';

    if (!lockAcquired) {
        const racedOrder = await findExistingOrderByIdempotency(userId, idempotencyKey);
        if (racedOrder) return { idempotentReplay: true, data: racedOrder };
        throw new AppError(409, 'CHECKOUT_IN_PROGRESS', 'Checkout is already in progress for this idempotency key.');
    }

    let shouldReleaseOnFailure = false;

    try {
        const orderData = await AppDataSource.transaction(async (manager) => {
            const reservations = (await manager.query(
                `SELECT id, user_id, product_id, quantity, status, expires_at
                 FROM reservations
                 WHERE id = $1
                 FOR UPDATE`,
                [reservationId],
            )) as Array<{
                id: number;
                user_id: number;
                product_id: number;
                quantity: number;
                status: string;
                expires_at: Date;
            }>;

            if (!reservations.length) {
                throw new AppError(404, 'RESERVATION_NOT_FOUND', `Reservation ${reservationId} not found.`);
            }

            const reservation = reservations[0];
            if (reservation.user_id !== userId) {
                throw new AppError(403, 'FORBIDDEN', 'Reservation does not belong to this user.');
            }
            if (reservation.status === 'CONFIRMED') {
                throw new AppError(409, 'RESERVATION_ALREADY_CONFIRMED', 'Reservation has already been checked out.');
            }
            if (reservation.status !== 'PENDING') {
                throw new AppError(409, 'RESERVATION_NOT_ACTIVE', `Reservation is ${reservation.status}.`);
            }
            if (new Date(reservation.expires_at).getTime() <= Date.now()) {
                throw new AppError(409, 'RESERVATION_EXPIRED', 'Reservation has expired. Please reserve again.');
            }

            const products = (await manager.query(
                `SELECT id, price, reserved_stock
                 FROM products
                 WHERE id = $1
                 FOR UPDATE`,
                [reservation.product_id],
            )) as Array<{ id: number; price: string; reserved_stock: number }>;

            if (!products.length) {
                throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product ${reservation.product_id} not found.`);
            }

            const unitPrice = products[0].price;
            const totalAmount = (Number(unitPrice) * reservation.quantity).toFixed(2);

            const [order] = (await manager.query(
                `INSERT INTO orders (user_id, reservation_id, idempotency_key, total_amount, status)
                 VALUES ($1, $2, $3, $4, 'PENDING')
                 RETURNING id, created_at`,
                [userId, reservationId, idempotencyKey, totalAmount],
            )) as Array<{ id: number; created_at: Date }>;

            await manager.query(
                `INSERT INTO order_items (order_id, product_id, quantity, price)
                 VALUES ($1, $2, $3, $4)`,
                [order.id, reservation.product_id, reservation.quantity, unitPrice],
            );

            // Payment step happens inside transaction; failure triggers automatic DB rollback
            shouldReleaseOnFailure = true;
            if (simulatePaymentFailure) {
                throw new AppError(402, 'PAYMENT_FAILED', 'Payment declined. Order rolled back and reservation released.');
            }

            await manager.query(
                `UPDATE products
                 SET reserved_stock = GREATEST(reserved_stock - $1, 0),
                     sold_stock = sold_stock + $1,
                     version = version + 1,
                     updated_at = NOW()
                 WHERE id = $2`,
                [reservation.quantity, reservation.product_id],
            );

            await manager.query(
                `UPDATE reservations SET status = 'CONFIRMED', updated_at = NOW() WHERE id = $1`,
                [reservationId],
            );

            await manager.query(
                `UPDATE orders SET status = 'CONFIRMED', updated_at = NOW() WHERE id = $1`,
                [order.id],
            );

            await manager.query(
                `DELETE FROM cart_items ci
                 USING carts c
                 WHERE ci.cart_id = c.id
                   AND c.user_id = $1
                   AND c.status = 'ACTIVE'
                   AND ci.product_id = $2
                   AND ci.quantity <= $3`,
                [userId, reservation.product_id, reservation.quantity],
            );

            await manager.query(
                `UPDATE carts c
                 SET status = 'CHECKED_OUT', updated_at = NOW()
                 WHERE c.user_id = $1
                   AND c.status = 'ACTIVE'
                   AND NOT EXISTS (SELECT 1 FROM cart_items ci WHERE ci.cart_id = c.id)`,
                [userId],
            );

            return {
                orderId: order.id,
                reservationId,
                userId,
                productId: reservation.product_id,
                quantity: reservation.quantity,
                unitPrice,
                totalAmount,
                status: 'CONFIRMED',
                idempotencyKey,
                createdAt: new Date(order.created_at).toISOString(),
            } satisfies OrderResponseData;
        });

        await finalizeRedisReservation(userId, orderData.productId);

        if (redisClient.isOpen) {
            await redisClient.set(
                REDIS_KEYS.checkoutIdempotency(userId, idempotencyKey),
                JSON.stringify(orderData),
                { EX: IDEMPOTENCY_TTL_SECONDS },
            );
        }

        return { idempotentReplay: false, data: orderData };
    } catch (error) {
        if (error instanceof AppError && error.code === 'RESERVATION_EXPIRED') {
            await releaseReservationInDbAndRedis(reservationId, userId, 'EXPIRED');
        } else if (shouldReleaseOnFailure) {
            await releaseReservationInDbAndRedis(reservationId, userId, 'CANCELLED');
        } else {
            const pgErr = error as { code?: string };
            if (pgErr.code === '23505') {
                const replay = await findExistingOrderByIdempotency(userId, idempotencyKey);
                if (replay) return { idempotentReplay: true, data: replay };
            }
        }
        throw error;
    } finally {
        if (redisClient.isOpen) {
            await redisClient.del(lockKey);
        }
    }
};
