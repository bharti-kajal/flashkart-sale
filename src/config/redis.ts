import crypto from 'node:crypto';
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
export const PRODUCT_DETAILS_TTL_SECONDS = 60;
export const PRODUCT_LIST_TTL_SECONDS = 60;
export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

export const REDIS_KEYS = {
    productStock: (productId: number): string => `flashkart:product:${productId}:stock`,
    productStockLock: (productId: number): string => `flashkart:lock:product:${productId}:stock`,
    productDetails: (productId: number): string => `flashkart:product:${productId}:details`,
    productListVersion: 'flashkart:products:list:version',
    productList: (version: string, queryHash: string): string => `flashkart:products:list:v${version}:${queryHash}`,
    userReservation: (userId: number, productId: number): string =>
        `flashkart:reservation:user:${userId}:product:${productId}`,
    reservationExpiryZSet: 'flashkart:reservations:expiry',
    checkoutIdempotency: (userId: number, key: string): string =>
        `flashkart:idempotency:order:${userId}:${key}`,
    checkoutLock: (userId: number, key: string): string =>
        `flashkart:lock:checkout:${userId}:${key}`,
};

const RELEASE_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
end
return 0
`;

/**
 * Acquires a short-lived distributed Redis lock and returns its token, or null if contended.
 */
export const acquireRedisLock = async (key: string, ttlSeconds = 30): Promise<string | null> => {
    if (!redisClient.isOpen) return 'no-redis';
    const token = crypto.randomUUID();
    const result = await redisClient.set(key, token, { NX: true, EX: ttlSeconds });
    return result === 'OK' ? token : null;
};

/**
 * Releases a distributed Redis lock only if the caller still owns the lock token.
 */
export const releaseRedisLock = async (key: string, token: string | null): Promise<void> => {
    if (!token || token === 'no-redis' || !redisClient.isOpen) return;
    await redisClient.eval(RELEASE_LOCK_LUA, {
        keys: [key],
        arguments: [token],
    });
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
