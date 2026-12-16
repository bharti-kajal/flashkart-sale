import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { getProductById, listProducts, updateProduct } from './product.service.js';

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

const updateBodySchema = z.object({
    name: z.string().trim().min(1).max(150).optional(),
    description: z.string().nullable().optional(),
    price: z.coerce.number().min(0).optional(),
    stock: z.coerce.number().int().min(0).optional(),
});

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
            const query = listQuerySchema.parse(request.query);
            const result = await listProducts(query);
            return reply.status(200).send(result);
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
            const result = await getProductById(id);
            return reply.status(200).send(result);
        },
    );

    app.patch(
        '/products/:id',
        {
            preHandler: [requireAuth],
            schema: {
                tags: ['Products'],
                summary: 'Update product details or stock safely (protected)',
                security: [{ bearerAuth: [] }],
                params: {
                    type: 'object',
                    required: ['id'],
                    properties: {
                        id: { type: 'integer', minimum: 1, description: 'Product ID' },
                    },
                },
                body: {
                    type: 'object',
                    properties: {
                        name: { type: 'string', minLength: 1, maxLength: 150 },
                        description: { type: 'string', nullable: true },
                        price: { type: 'number', minimum: 0 },
                        stock: { type: 'integer', minimum: 0 },
                    },
                },
            },
        },
        async (request, reply) => {
            const { id } = paramsSchema.parse(request.params);
            const body = updateBodySchema.parse(request.body);
            const updated = await updateProduct(id, body);
            return reply.status(200).send({
                message: 'Product updated successfully.',
                data: updated,
            });
        },
    );
};
