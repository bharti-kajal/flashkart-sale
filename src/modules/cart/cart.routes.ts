import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { reserveStock } from '../reservation/reservation.service.js';

const reserveBodySchema = z.object({
    userId: z.coerce.number().int().positive(),
    productId: z.coerce.number().int().positive(),
    quantity: z.coerce.number().int().min(1).max(10).default(1),
});

export const registerCartRoutes = async (app: FastifyInstance): Promise<void> => {
    app.post(
        '/cart/reserve',
        {
            schema: {
                tags: ['Cart'],
                summary: 'Atomically reserve product stock for 5 minutes',
                body: {
                    type: 'object',
                    required: ['userId', 'productId'],
                    properties: {
                        userId: { type: 'integer', minimum: 1, example: 1 },
                        productId: { type: 'integer', minimum: 1, example: 1 },
                        quantity: { type: 'integer', minimum: 1, maximum: 10, default: 1, example: 1 },
                    },
                },
            },
        },
        async (request, reply) => {
            const body = reserveBodySchema.parse(request.body);
            const reservation = await reserveStock(body);

            return reply.status(201).send({
                message: 'Stock reserved for 5 minutes.',
                data: reservation,
            });
        },
    );
};
