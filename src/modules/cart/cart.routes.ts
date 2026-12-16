import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { reserveStock } from '../reservation/reservation.service.js';

const reserveBodySchema = z.object({
    productId: z.coerce.number().int().positive(),
    quantity: z.coerce.number().int().min(1).max(10).default(1),
});

export const registerCartRoutes = async (app: FastifyInstance): Promise<void> => {
    app.post(
        '/cart/reserve',
        {
            preHandler: [requireAuth],
            schema: {
                tags: ['Stock Reservation API'],
                summary: 'Stock Reservation API — Reserve stock atomically for 5 minutes (authenticated)',
                security: [{ bearerAuth: [] }],
                body: {
                    type: 'object',
                    required: ['productId'],
                    properties: {
                        productId: { type: 'integer', minimum: 1 },
                        quantity: { type: 'integer', minimum: 1, maximum: 10, default: 1 },
                    },
                },
            },
        },
        async (request, reply) => {
            const body = reserveBodySchema.parse(request.body);
            const reservation = await reserveStock({
                userId: request.user!.id,
                productId: body.productId,
                quantity: body.quantity,
            });

            return reply.status(201).send({
                message: 'Stock reserved for 5 minutes.',
                data: reservation,
            });
        },
    );
};
