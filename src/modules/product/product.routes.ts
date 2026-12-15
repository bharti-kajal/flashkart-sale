import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppDataSource } from '../../config/database.js';
import { REDIS_KEYS, redisClient } from '../../config/redis.js';
import { AppError } from '../../middleware/error-handler.js';

const PRODUCT_CACHE_TTL_SECONDS = 60;

const SORT_COLUMNS: Record<string, string> = {
    id: 'id',
    name: 'name',
    price: 'price',
    stock: 'stock',
    createdAt: 'created_at',
};

const listQuerySchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
    search: z.string().trim().min(1).optional(),
    minPrice: z.coerce.number().min(0).optional(),
    maxPrice: z.coerce.number().min(0).optional(),
    inStock: z
        .enum(['true', 'false'])
        .transform((val) => val === 'true')
        .optional(),
    sortBy: z.enum(['id', 'name', 'price', 'stock', 'createdAt']).default('id'),
    sortOrder: z.enum(['asc', 'desc']).default('asc'),
});

const paramsSchema = z.object({ id: z.coerce.number().int().positive() });

export const registerProductRoutes = async (app: FastifyInstance): Promise<void> => {
    app.get(
        '/products',
        {
            schema: {
                tags: ['Products'],
                summary: 'List products with pagination, filtering, and sorting',
                querystring: {
                    type: 'object',
                    properties: {
                        page: { type: 'integer', minimum: 1, default: 1, description: 'Page number' },
                        limit: { type: 'integer', minimum: 1, maximum: 100, default: 10, description: 'Items per page' },
                        search: { type: 'string', description: 'Filter by name or description' },
                        minPrice: { type: 'number', minimum: 0, description: 'Minimum product price' },
                        maxPrice: { type: 'number', minimum: 0, description: 'Maximum product price' },
                        inStock: { type: 'string', enum: ['true', 'false'], description: 'Filter by stock availability' },
                        sortBy: {
                            type: 'string',
                            enum: ['id', 'name', 'price', 'stock', 'createdAt'],
                            default: 'id',
                        },
                        sortOrder: { type: 'string', enum: ['asc', 'desc'], default: 'asc' },
                    },
                },
            },
        },
        async (request, reply) => {
            const { page, limit, search, minPrice, maxPrice, inStock, sortBy, sortOrder } =
                listQuerySchema.parse(request.query);

            if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
                throw new AppError(400, 'INVALID_PRICE_RANGE', 'minPrice cannot be greater than maxPrice.');
            }

            const conditions: string[] = [];
            const params: unknown[] = [];

            if (search) {
                params.push(`%${search}%`);
                conditions.push(`(name ILIKE $${params.length} OR COALESCE(description, '') ILIKE $${params.length})`);
            }
            if (minPrice !== undefined) {
                params.push(minPrice);
                conditions.push(`price >= $${params.length}`);
            }
            if (maxPrice !== undefined) {
                params.push(maxPrice);
                conditions.push(`price <= $${params.length}`);
            }
            if (inStock !== undefined) {
                conditions.push(inStock ? `stock > 0` : `stock = 0`);
            }

            const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const orderColumn = SORT_COLUMNS[sortBy];
            const orderDirection = sortOrder.toUpperCase();
            const offset = (page - 1) * limit;

            const countRows = (await AppDataSource.query(
                `SELECT COUNT(*)::int AS total FROM products ${whereClause}`,
                params,
            )) as Array<{ total: number }>;

            const total = countRows[0]?.total ?? 0;

            const rows = (await AppDataSource.query(
                `SELECT id, name, description, price, stock,
                        reserved_stock AS "reservedStock",
                        sold_stock AS "soldStock",
                        created_at AS "createdAt"
                 FROM products
                 ${whereClause}
                 ORDER BY ${orderColumn} ${orderDirection}
                 LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
                [...params, limit, offset],
            )) as Array<{
                id: number;
                name: string;
                description: string | null;
                price: string;
                stock: number;
                reservedStock: number;
                soldStock: number;
                createdAt: Date;
            }>;

            const stockValues =
                rows.length && redisClient.isOpen
                    ? await redisClient.mGet(rows.map((r) => REDIS_KEYS.productStock(r.id)))
                    : [];

            const data = rows.map((row, idx) => ({
                id: row.id,
                name: row.name,
                description: row.description,
                price: row.price,
                availableStock: stockValues[idx] !== null && stockValues[idx] !== undefined ? Number(stockValues[idx]) : row.stock,
                reservedStock: row.reservedStock,
                soldStock: row.soldStock,
                createdAt: row.createdAt,
            }));

            const totalPages = Math.ceil(total / limit);

            return reply.status(200).send({
                data,
                pagination: {
                    page,
                    limit,
                    total,
                    totalPages,
                    hasNext: page < totalPages,
                    hasPrev: page > 1,
                },
            });
        },
    );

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
