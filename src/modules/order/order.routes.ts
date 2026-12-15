import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../middleware/error-handler.js';
import { checkoutOrder } from './order.service.js';

const checkoutBodySchema = z.object({
    userId: z.coerce.number().int().positive(),
    reservationId: z.coerce.number().int().positive(),
    idempotencyKey: z.string().trim().min(1).max(128).optional(),
    simulatePaymentFailure: z.boolean().optional().default(false),
});

export const registerOrderRoutes = async (app: FastifyInstance): Promise<void> => {
    app.post(
        '/order/checkout',
        {
            schema: {
                tags: ['Checkout API'],
                summary: 'Checkout API — Convert reservation into order with transaction & idempotency',
                headers: {
                    type: 'object',
                    properties: {
                        'idempotency-key': {
                            type: 'string',
                            minLength: 1,
                            maxLength: 128,
                            description: 'Unique client idempotency key to prevent duplicate orders',
                        },
                    },
                },
                body: {
                    type: 'object',
                    required: ['userId', 'reservationId'],
                    properties: {
                        userId: { type: 'integer', minimum: 1 },
                        reservationId: { type: 'integer', minimum: 1 },
                        idempotencyKey: {
                            type: 'string',
                            minLength: 1,
                            maxLength: 128,
                            description: 'Optional if Idempotency-Key header is provided',
                        },
                        simulatePaymentFailure: {
                            type: 'boolean',
                            default: false,
                            description: 'Set true to test transaction rollback and reservation release',
                        },
                    },
                },
            },
        },
        async (request, reply) => {
            const body = checkoutBodySchema.parse(request.body);
            const headerKey = request.headers['idempotency-key'];
            const idempotencyKey =
                (typeof headerKey === 'string' && headerKey.trim()) || body.idempotencyKey;

            if (!idempotencyKey) {
                throw new AppError(
                    400,
                    'MISSING_IDEMPOTENCY_KEY',
                    'Provide Idempotency-Key header or idempotencyKey in request body.',
                );
            }

            const result = await checkoutOrder({
                userId: body.userId,
                reservationId: body.reservationId,
                idempotencyKey,
                simulatePaymentFailure: body.simulatePaymentFailure,
            });

            return reply.status(result.idempotentReplay ? 200 : 201).send({
                message: result.idempotentReplay
                    ? 'Order already processed (idempotent replay).'
                    : 'Order confirmed successfully.',
                idempotentReplay: result.idempotentReplay,
                data: result.data,
            });
        },
    );
};
