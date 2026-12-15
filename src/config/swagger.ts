import { FastifyInstance } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';

/**
 * Registers OpenAPI 3.0 spec generation and interactive Swagger UI at /docs.
 */
export const registerSwagger = async (app: FastifyInstance): Promise<void> => {
    await app.register(swagger, {
        openapi: {
            info: {
                title: 'FlashKart High-Concurrency Flash Sale API',
                description:
                    'Backend API for atomic stock reservation (5-minute TTL), product caching, and concurrency-safe checkout.',
                version: '1.0.0',
            },
            tags: [
                { name: 'System', description: 'Service health and status' },
                { name: 'Products', description: 'Product catalog and live stock' },
                { name: 'Cart', description: 'Atomic flash-sale stock reservation' },
            ],
        },
    });

    await app.register(swaggerUi, {
        routePrefix: '/docs',
        uiConfig: {
            docExpansion: 'list',
            deepLinking: true,
        },
    });
};
