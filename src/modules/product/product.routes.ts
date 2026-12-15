import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppDataSource } from '../../config/database.js';
import { REDIS_KEYS, redisClient } from '../../config/redis.js';
import { AppError } from '../../middleware/error-handler.js';

const PRODUCT_CACHE_TTL_SECONDS = 60;
const paramsSchema = z.object({ id: z.coerce.number().int().positive() });

export const registerProductRoutes = async (app: FastifyInstance): Promise<void> => {
    app.get(
        '/products/:id',
        {
            schema: {
                tags: ['Products'],
                summary: 'Get product details and live available stock',
                params: {
                    type: 'object',
                    required: ['id'],
                    properties: {
                        id: { type: 'integer', minimum: 1, description: 'Product ID' },
                    },
                },
            },
        },
        async (request, reply) => {
        const { id } = paramsSchema.parse(request.params);
        const detailsKey = REDIS_KEYS.productDetails(id);
        const stockKey = REDIS_KEYS.productStock(id);

        const [cachedDetails, liveStock] = await Promise.all([
            redisClient.get(detailsKey),
            redisClient.get(stockKey),
        ]);

        if (cachedDetails) {
            const product = JSON.parse(cachedDetails) as Record<string, unknown>;
            return reply.status(200).send({
                data: {
                    ...product,
                    availableStock: liveStock !== null ? Number(liveStock) : product.availableStock,
                },
                cacheHit: true,
            });
        }

        const rows = (await AppDataSource.query(
            `SELECT id, name, description, price, stock, reserved_stock AS "reservedStock", sold_stock AS "soldStock"
             FROM products WHERE id = $1`,
            [id],
        )) as Array<Record<string, unknown> & { stock: number }>;

        if (!rows.length) {
            throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product ${id} not found.`);
        }

        await redisClient.set(stockKey, String(rows[0].stock), { NX: true });
        const currentStock = await redisClient.get(stockKey);

        const payload = {
            id: rows[0].id,
            name: rows[0].name,
            description: rows[0].description,
            price: rows[0].price,
            availableStock: currentStock !== null ? Number(currentStock) : rows[0].stock,
            reservedStock: rows[0].reservedStock,
            soldStock: rows[0].soldStock,
        };

        await redisClient.set(detailsKey, JSON.stringify(payload), { EX: PRODUCT_CACHE_TTL_SECONDS });
        return reply.status(200).send({ data: payload, cacheHit: false });
        },
    );
};
