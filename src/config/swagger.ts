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
                    'Backend API for JWT-authenticated atomic stock reservation (5-minute TTL), product caching, and payment-safe transactional checkout.',
                version: '1.0.0',
            },
            components: {
                securitySchemes: {
                    bearerAuth: {
                        type: 'http',
                        scheme: 'bearer',
                        bearerFormat: 'JWT',
                    },
                },
            },
            tags: [
                { name: 'System', description: 'Service health and status' },
                { name: 'Auth', description: 'User registration, login, and JWT identity' },
                { name: 'Products', description: 'Product catalog, live stock, and updates' },
                {
                    name: 'Stock Reservation API',
                    description: 'Atomic 5-minute stock reservation using Redis Lua scripts',
                },
                {
                    name: 'Checkout API',
                    description: 'Idempotent checkout with out-of-transaction payment and rollback',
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
