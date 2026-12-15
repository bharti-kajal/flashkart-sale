import 'reflect-metadata';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { AppDataSource } from './config/database.js';
import { connectRedis, disconnectRedis, redisClient } from './config/redis.js';
import { registerSwagger } from './config/swagger.js';
import { registerErrorHandler } from './middleware/error-handler.js';
import { startReservationExpirySweeper, warmProductStockCache } from './modules/reservation/reservation.service.js';
import { registerRoutes } from './routes/index.js';

const app = Fastify({ logger: true });

registerErrorHandler(app);

const checkPostgres = async (): Promise<boolean> => {
    if (!AppDataSource.isInitialized) return false;
    try {
        await AppDataSource.query('SELECT 1');
        return true;
    } catch {
        return false;
    }
};

const checkRedis = async (): Promise<boolean> => {
    if (!redisClient.isOpen) return false;
    try {
        return (await redisClient.ping()) === 'PONG';
    } catch {
        return false;
    }
};

const startServer = async (): Promise<void> => {
    let stopSweeper: (() => void) | undefined;

    try {
        await AppDataSource.initialize();
        await AppDataSource.runMigrations();
        await connectRedis();
        await warmProductStockCache();
        stopSweeper = startReservationExpirySweeper(5000);

        await app.register(helmet, { contentSecurityPolicy: false });
        await app.register(cors);
        await app.register(rateLimit, {
            max: Number(process.env.RATE_LIMIT_MAX) || 1000,
            timeWindow: '1 minute',
        });
        await registerSwagger(app);

        app.get(
            '/health',
            {
                schema: {
                    tags: ['System'],
                    summary: 'Check PostgreSQL and Redis connectivity',
                },
            },
            async (_req, reply) => {
                const [postgresUp, redisUp] = await Promise.all([checkPostgres(), checkRedis()]);
                const healthy = postgresUp && redisUp;

                return reply.status(healthy ? 200 : 503).send({
                    status: healthy ? 'ok' : 'degraded',
                    postgres: postgresUp ? 'up' : 'down',
                    redis: redisUp ? 'up' : 'down',
                    uptimeSeconds: Math.floor(process.uptime()),
                    timestamp: new Date().toISOString(),
                });
            },
        );

        await app.register(registerRoutes);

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
