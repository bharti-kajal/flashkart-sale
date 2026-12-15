import { createClient } from 'redis';
import dotenv from 'dotenv';

dotenv.config();

export const redisClient = createClient({
    socket: {
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
        reconnectStrategy: (retries) => Math.min(retries * 100, 3000),
    },
    password: process.env.REDIS_PASSWORD || undefined,
});

redisClient.on('error', (err) => {
    console.error('Redis client error:', err);
});

export const RESERVATION_TTL_SECONDS = 5 * 60; // 5 minutes

export const REDIS_KEYS = {
    productStock: (productId: number): string => `flashkart:product:${productId}:stock`,
    productDetails: (productId: number): string => `flashkart:product:${productId}:details`,
    userReservation: (userId: number, productId: number): string =>
        `flashkart:reservation:user:${userId}:product:${productId}`,
    reservationExpiryZSet: 'flashkart:reservations:expiry',
    checkoutIdempotency: (userId: number, key: string): string =>
        `flashkart:idempotency:order:${userId}:${key}`,
    checkoutLock: (userId: number, key: string): string =>
        `flashkart:lock:checkout:${userId}:${key}`,
};

/**
 * Connects the shared Redis client if it is not already open.
 */
export const connectRedis = async (): Promise<void> => {
    if (!redisClient.isOpen) {
        await redisClient.connect();
    }
};

/**
 * Gracefully closes the shared Redis client.
 */
export const disconnectRedis = async (): Promise<void> => {
    if (redisClient.isOpen) {
        await redisClient.quit();
    }
};
