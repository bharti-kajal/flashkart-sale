import { AppDataSource } from '../../config/database.js';
import {
    acquireRedisLock,
    IDEMPOTENCY_TTL_SECONDS,
    REDIS_KEYS,
    redisClient,
    releaseRedisLock,
} from '../../config/redis.js';
import { AppError } from '../../middleware/error-handler.js';
import { FINALIZE_RESERVATION_LUA } from '../../redis/reservation.scripts.js';
import { invalidateProductCache } from '../product/product.service.js';
import {
    getRedisReservationRef,
    releaseRedisReservationEntry,
    releaseReservationDbState,
} from '../reservation/reservation.service.js';
import { processPayment } from './payment.service.js';

export interface CheckoutInput {
    userId: number;
    reservationId: number;
    idempotencyKey: string;
    simulatePaymentFailure?: boolean;
}

export interface OrderResponseData {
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

const finalizeRedisReservation = async (userId: number, productId: number): Promise<void> => {
    if (!redisClient.isOpen) return;
    const ref = await getRedisReservationRef(userId, productId);
    if (ref) {
        await redisClient.eval(FINALIZE_RESERVATION_LUA, {
            keys: [REDIS_KEYS.userReservation(userId, productId), REDIS_KEYS.reservationExpiryZSet],
            arguments: [ref.member, ref.token],
        });
    }
    await invalidateProductCache(productId);
};

const releaseReservationInDbAndRedis = async (
    reservationId: number,
    userId: number,
    targetStatus: 'CANCELLED' | 'EXPIRED',
    failedOrderId?: number,
): Promise<void> => {
    let productId: number | null = null;
    let quantity = 0;

    await AppDataSource.transaction(async (manager) => {
        if (failedOrderId !== undefined) {
            await manager.query(
                `UPDATE orders SET status = 'FAILED', updated_at = NOW() WHERE id = $1 AND status = 'PENDING'`,
                [failedOrderId],
            );
        }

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

        await releaseReservationDbState(manager, { userId, productId, quantity });
    });

    if (productId !== null && redisClient.isOpen) {
        const ref = await getRedisReservationRef(userId, productId);
        if (ref) {
            await releaseRedisReservationEntry(productId, userId, quantity, ref.member, ref.token);
        }
        await invalidateProductCache(productId);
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

    if (existing.status === 'CONFIRMED' && redisClient.isOpen) {
        await redisClient.set(
            REDIS_KEYS.checkoutIdempotency(userId, idempotencyKey),
            JSON.stringify(existing),
            { EX: IDEMPOTENCY_TTL_SECONDS },
        );
    }

    return existing;
};

const handleExistingOrderStatus = (existing: OrderResponseData): { idempotentReplay: boolean; data: OrderResponseData } => {
    if (existing.status === 'CONFIRMED') {
        return { idempotentReplay: true, data: existing };
    }
    if (existing.status === 'PENDING') {
        throw new AppError(409, 'CHECKOUT_IN_PROGRESS', 'Checkout is already in progress for this idempotency key.');
    }
    throw new AppError(
        409,
        'ORDER_ALREADY_FAILED',
        `Previous checkout attempt for this idempotency key ended with status ${existing.status}. Use a new reservation and idempotency key.`,
    );
};

/**
 * Validates a 5-minute reservation, creates a PENDING order in a short DB transaction,
 * executes payment outside DB transactions, and confirms or rolls back atomically.
 */
export const checkoutOrder = async ({
    userId,
    reservationId,
    idempotencyKey,
    simulatePaymentFailure = false,
}: CheckoutInput): Promise<{ idempotentReplay: boolean; data: OrderResponseData }> => {
    const existingBefore = await findExistingOrderByIdempotency(userId, idempotencyKey);
    if (existingBefore) {
        return handleExistingOrderStatus(existingBefore);
    }

    const lockKey = REDIS_KEYS.checkoutLock(userId, idempotencyKey);
    const lockToken = await acquireRedisLock(lockKey, 30);

    if (!lockToken) {
        const racedOrder = await findExistingOrderByIdempotency(userId, idempotencyKey);
        if (racedOrder) return handleExistingOrderStatus(racedOrder);
        throw new AppError(409, 'CHECKOUT_IN_PROGRESS', 'Checkout is already in progress for this idempotency key.');
    }

    let preparedOrder: {
        orderId: number;
        productId: number;
        quantity: number;
        unitPrice: string;
        totalAmount: string;
        createdAt: Date;
    } | null = null;

    try {
        // Phase 1: Short transaction to validate reservation and insert PENDING order
        preparedOrder = await AppDataSource.transaction(async (manager) => {
            const reservations = (await manager.query(
                `SELECT id, user_id, product_id, quantity, status, expires_at
                 FROM reservations
                 WHERE id = $1
                 FOR UPDATE`,
                [reservationId],
            )) as Array<{
                id: number;
                user_id: number | null;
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

            const products = (await manager.query(`SELECT id, price FROM products WHERE id = $1`, [
                reservation.product_id,
            ])) as Array<{ id: number; price: string }>;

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

            return {
                orderId: order.id,
                productId: reservation.product_id,
                quantity: Number(reservation.quantity),
                unitPrice,
                totalAmount,
                createdAt: order.created_at,
            };
        });

        // Phase 2: External payment call strictly OUTSIDE any PostgreSQL transaction
        await processPayment({
            orderId: preparedOrder.orderId,
            userId,
            amount: preparedOrder.totalAmount,
            simulatePaymentFailure,
        });

        // Phase 3: Short transaction to finalize stock, reservation, order, and cart
        const orderData = await AppDataSource.transaction(async (manager) => {
            const lockedReservations = (await manager.query(
                `SELECT status FROM reservations WHERE id = $1 FOR UPDATE`,
                [reservationId],
            )) as Array<{ status: string }>;

            if (!lockedReservations.length || lockedReservations[0].status !== 'PENDING') {
                throw new AppError(
                    409,
                    'RESERVATION_EXPIRED',
                    'Reservation was released before payment confirmation completed.',
                );
            }

            await manager.query(`SELECT id FROM products WHERE id = $1 FOR UPDATE`, [preparedOrder!.productId]);

            await manager.query(
                `UPDATE products
                 SET reserved_stock = GREATEST(reserved_stock - $1, 0),
                     sold_stock = sold_stock + $1,
                     version = version + 1,
                     updated_at = NOW()
                 WHERE id = $2`,
                [preparedOrder!.quantity, preparedOrder!.productId],
            );

            await manager.query(
                `UPDATE reservations SET status = 'CONFIRMED', updated_at = NOW() WHERE id = $1`,
                [reservationId],
            );

            await manager.query(
                `UPDATE orders SET status = 'CONFIRMED', updated_at = NOW() WHERE id = $1`,
                [preparedOrder!.orderId],
            );

            await manager.query(
                `DELETE FROM cart_items ci
                 USING carts c
                 WHERE ci.cart_id = c.id
                   AND c.user_id = $1
                   AND c.status = 'ACTIVE'
                   AND ci.product_id = $2
                   AND ci.quantity <= $3`,
                [userId, preparedOrder!.productId, preparedOrder!.quantity],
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
                orderId: preparedOrder!.orderId,
                reservationId,
                userId,
                productId: preparedOrder!.productId,
                quantity: preparedOrder!.quantity,
                unitPrice: preparedOrder!.unitPrice,
                totalAmount: preparedOrder!.totalAmount,
                status: 'CONFIRMED',
                idempotencyKey,
                createdAt: new Date(preparedOrder!.createdAt).toISOString(),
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
            await releaseReservationInDbAndRedis(reservationId, userId, 'EXPIRED', preparedOrder?.orderId);
        } else if (preparedOrder !== null) {
            await releaseReservationInDbAndRedis(reservationId, userId, 'CANCELLED', preparedOrder.orderId);
        } else {
            const pgErr = error as { code?: string };
            if (pgErr.code === '23505') {
                const replay = await findExistingOrderByIdempotency(userId, idempotencyKey);
                if (replay) return handleExistingOrderStatus(replay);
            }
        }
        throw error;
    } finally {
        await releaseRedisLock(lockKey, lockToken);
    }
};
