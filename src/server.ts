import 'reflect-metadata';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { AppDataSource } from './config/database.js';
import { connectRedis, disconnectRedis, redisClient } from './config/redis.js';
import { registerErrorHandler } from './middleware/error-handler.js';
import { registerCartRoutes } from './routes/cart.routes.js';
import { registerProductRoutes } from './routes/product.routes.js';
import { startReservationExpirySweeper, warmProductStockCache } from './services/reservation.service.js';

const app = Fastify({ logger: true });

registerErrorHandler(app);

const startServer = async (): Promise<void> => {
    let stopSweeper: (() => void) | undefined;

    try {
        await AppDataSource.initialize();
        await AppDataSource.runMigrations();
        await connectRedis();
        await warmProductStockCache();
        stopSweeper = startReservationExpirySweeper(5000);

        await app.register(helmet);
        await app.register(cors);
        await app.register(rateLimit, {
            max: Number(process.env.RATE_LIMIT_MAX) || 1000,
            timeWindow: '1 minute',
        });

        app.get('/health', async (_req, reply) => {
            const dbOk = AppDataSource.isInitialized;
            const redisOk = redisClient.isOpen && (await redisClient.ping()) === 'PONG';
            return reply.status(dbOk && redisOk ? 200 : 503).send({
                status: dbOk && redisOk ? 'ok' : 'degraded',
                postgres: dbOk ? 'up' : 'down',
                redis: redisOk ? 'up' : 'down',
            });
        });

        await app.register(registerProductRoutes);
        await app.register(registerCartRoutes);

        const shutdown = async (signal: string): Promise<void> => {
            app.log.info(`Received ${signal}, shutting down...`);
            stopSweeper?.();
            await app.close();
            await disconnectRedis();
            if (AppDataSource.isInitialized) await AppDataSource.destroy();
            process.exit(0);
        };

        process.once('SIGINT', () => void shutdown('SIGINT'));
        process.once('SIGTERM', () => void shutdown('SIGTERM'));

        await app.listen({ port: Number(process.env.PORT) || 3000, host: '0.0.0.0' });
    } catch (error) {
        stopSweeper?.();
        app.log.error({ err: error }, 'Application startup failed');
        process.exit(1);
    }
};

void startServer();
