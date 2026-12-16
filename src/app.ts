import Fastify, { FastifyInstance, FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { AppDataSource } from './config/database.js';
import { redisClient } from './config/redis.js';
import { registerSwagger } from './config/swagger.js';
import { registerErrorHandler } from './middleware/error-handler.js';
import { registerRoutes } from './routes/index.js';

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

export interface BuildAppOptions {
    logger?: FastifyServerOptions['logger'];
    enableRateLimit?: boolean;
    enableSwagger?: boolean;
}

/**
 * Builds and configures the Fastify application instance without binding to a port,
 * making it reusable across production startup and integration tests.
 */
export const buildApp = async (options: BuildAppOptions = {}): Promise<FastifyInstance> => {
    const app = Fastify({ logger: options.logger ?? true });

    registerErrorHandler(app);

    await app.register(helmet, { contentSecurityPolicy: false });
    await app.register(cors);

    if (options.enableRateLimit !== false) {
        await app.register(rateLimit, {
            max: Number(process.env.RATE_LIMIT_MAX) || 1000,
            timeWindow: '1 minute',
        });
    }

    if (options.enableSwagger !== false) {
        await registerSwagger(app);
    }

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

    return app;
};
