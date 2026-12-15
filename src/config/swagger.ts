import { FastifyInstance } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';

/**
 * Registers OpenAPI 3.0 spec generation and interactive Swagger UI at /.
 */
export const registerSwagger = async (app: FastifyInstance): Promise<void> => {
    await app.register(swagger, {
        openapi: {
            info: {
                title: 'FlashKart – Stock Reservation & Flash Sale API',
                description:
                    'Backend API for atomic stock reservation (5-minute TTL), product caching, and concurrency-safe checkout.',
                version: '1.0.0',
            },
            tags: [
                { name: 'System', description: 'Service health and status' },
                { name: 'Products', description: 'Product catalog and live stock' },
                {
                    name: 'Stock Reservation API',
                    description: 'Atomic 5-minute stock reservation using Redis Lua scripts',
                },
                {
                    name: 'Checkout API',
                    description: 'Transactional order checkout with idempotency and rollback',
                },
            ],
        },
    });

    await app.register(swaggerUi, {
        routePrefix: '/',
        uiConfig: {
            docExpansion: 'list',
            deepLinking: true,
        },
    });
};
