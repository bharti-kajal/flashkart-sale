import { AppDataSource } from '../../config/database.js';
import {
    acquireRedisLock,
    PRODUCT_DETAILS_TTL_SECONDS,
    PRODUCT_LIST_TTL_SECONDS,
    REDIS_KEYS,
    redisClient,
    releaseRedisLock,
} from '../../config/redis.js';
import { AppError } from '../../middleware/error-handler.js';

export interface ProductListQuery {
    page: number;
    limit: number;
    search?: string;
    minPrice?: number;
    maxPrice?: number;
    inStock?: boolean;
    sortBy: 'id' | 'name' | 'price' | 'stock' | 'createdAt';
    sortOrder: 'asc' | 'desc';
}

export interface UpdateProductInput {
    name?: string;
    description?: string | null;
    price?: number;
    stock?: number;
}

const SORT_COLUMNS: Record<ProductListQuery['sortBy'], string> = {
    id: 'id',
    name: 'name',
    price: 'price',
    stock: 'stock',
    createdAt: 'created_at',
};

interface ProductListItem {
    id: number;
    name: string;
    description: string | null;
    price: string;
    availableStock: number;
    reservedStock: number;
    soldStock: number;
    createdAt: Date | string;
}

/**
 * Invalidates both product detail cache and paginated list caches in O(1)
 * using a Redis version bump (avoids expensive KEYS/SCAN operations).
 */
export const invalidateProductCache = async (productId: number): Promise<void> => {
    if (!redisClient.isOpen) return;
    await Promise.all([
        redisClient.del(REDIS_KEYS.productDetails(productId)),
        redisClient.incr(REDIS_KEYS.productListVersion),
    ]);
};

export const listProducts = async (query: ProductListQuery) => {
    const { page, limit, search, minPrice, maxPrice, inStock, sortBy, sortOrder } = query;

    if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
        throw new AppError(400, 'INVALID_PRICE_RANGE', 'minPrice cannot be greater than maxPrice.');
    }

    const version = redisClient.isOpen ? (await redisClient.get(REDIS_KEYS.productListVersion)) || '1' : '1';
    const listCacheKey = REDIS_KEYS.productList(
        version,
        JSON.stringify({ page, limit, search, minPrice, maxPrice, inStock, sortBy, sortOrder }),
    );

    if (redisClient.isOpen) {
        const cached = await redisClient.get(listCacheKey);
        if (cached) {
            const parsed = JSON.parse(cached) as { data: ProductListItem[]; pagination: Record<string, unknown> };
            const stockValues = parsed.data.length
                ? await redisClient.mGet(parsed.data.map((p) => REDIS_KEYS.productStock(p.id)))
                : [];
            const data = parsed.data.map((item, idx) => ({
                ...item,
                availableStock:
                    stockValues[idx] !== null && stockValues[idx] !== undefined
                        ? Number(stockValues[idx])
                        : item.availableStock,
            }));
            return { data, pagination: parsed.pagination, cacheHit: true };
        }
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

    const data: ProductListItem[] = rows.map((row, idx) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        price: row.price,
        availableStock:
            stockValues[idx] !== null && stockValues[idx] !== undefined ? Number(stockValues[idx]) : row.stock,
        reservedStock: row.reservedStock,
        soldStock: row.soldStock,
        createdAt: row.createdAt,
    }));

    const totalPages = Math.ceil(total / limit);
    const pagination = {
        page,
        limit,
        total,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1,
    };

    if (redisClient.isOpen) {
        await redisClient.set(listCacheKey, JSON.stringify({ data, pagination }), {
            EX: PRODUCT_LIST_TTL_SECONDS,
        });
    }

    return { data, pagination, cacheHit: false };
};

export const getProductById = async (id: number) => {
    const detailsKey = REDIS_KEYS.productDetails(id);
    const stockKey = REDIS_KEYS.productStock(id);

    if (redisClient.isOpen) {
        const [cachedDetails, liveStock] = await Promise.all([
            redisClient.get(detailsKey),
            redisClient.get(stockKey),
        ]);

        if (cachedDetails) {
            const product = JSON.parse(cachedDetails) as Record<string, unknown>;
            return {
                data: {
                    ...product,
                    availableStock: liveStock !== null ? Number(liveStock) : product.availableStock,
                },
                cacheHit: true,
            };
        }
    }

    const rows = (await AppDataSource.query(
        `SELECT id, name, description, price, stock, reserved_stock AS "reservedStock", sold_stock AS "soldStock"
         FROM products WHERE id = $1`,
        [id],
    )) as Array<Record<string, unknown> & { stock: number }>;

    if (!rows.length) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product ${id} not found.`);
    }

    let currentStock: string | null = null;
    if (redisClient.isOpen) {
        await redisClient.set(stockKey, String(rows[0].stock), { NX: true });
        currentStock = await redisClient.get(stockKey);
    }

    const payload = {
        id: rows[0].id,
        name: rows[0].name,
        description: rows[0].description,
        price: rows[0].price,
        availableStock: currentStock !== null ? Number(currentStock) : rows[0].stock,
        reservedStock: rows[0].reservedStock,
        soldStock: rows[0].soldStock,
    };

    if (redisClient.isOpen) {
        await redisClient.set(detailsKey, JSON.stringify(payload), { EX: PRODUCT_DETAILS_TTL_SECONDS });
    }

    return { data: payload, cacheHit: false };
};

/**
 * Updates product fields and protects Redis/PostgreSQL stock consistency with
 * a per-product distributed lock and transactional row lock.
 */
export const updateProduct = async (id: number, input: UpdateProductInput) => {
    if (
        input.name === undefined &&
        input.description === undefined &&
        input.price === undefined &&
        input.stock === undefined
    ) {
        throw new AppError(400, 'EMPTY_UPDATE', 'Provide at least one field to update.');
    }

    const lockKey = REDIS_KEYS.productStockLock(id);
    const lockToken = input.stock !== undefined ? await acquireRedisLock(lockKey, 15) : 'no-lock-needed';

    if (input.stock !== undefined && !lockToken) {
        throw new AppError(409, 'STOCK_UPDATE_IN_PROGRESS', 'Another stock update is currently in progress.');
    }

    try {
        const updatedProduct = await AppDataSource.transaction(async (manager) => {
            const existing = (await manager.query(`SELECT id, stock FROM products WHERE id = $1 FOR UPDATE`, [
                id,
            ])) as Array<{ id: number; stock: number }>;

            if (!existing.length) {
                throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product ${id} not found.`);
            }

            const sets: string[] = [];
            const params: unknown[] = [];

            if (input.name !== undefined) {
                params.push(input.name);
                sets.push(`name = $${params.length}`);
            }
            if (input.description !== undefined) {
                params.push(input.description);
                sets.push(`description = $${params.length}`);
            }
            if (input.price !== undefined) {
                params.push(input.price.toFixed(2));
                sets.push(`price = $${params.length}`);
            }
            if (input.stock !== undefined) {
                params.push(input.stock);
                sets.push(`stock = $${params.length}`);
            }

            sets.push('version = version + 1', 'updated_at = NOW()');
            params.push(id);

            const [updated] = (await manager.query(
                `UPDATE products SET ${sets.join(', ')}
                 WHERE id = $${params.length}
                 RETURNING id, name, description, price, stock AS "availableStock",
                           reserved_stock AS "reservedStock", sold_stock AS "soldStock"`,
                params,
            )) as [Array<Record<string, unknown> & { availableStock: number }>, number];

            if (input.stock !== undefined && redisClient.isOpen) {
                await redisClient.set(REDIS_KEYS.productStock(id), String(updated[0].availableStock));
            }

            return updated[0];
        });

        await invalidateProductCache(id);
        return updatedProduct;
    } finally {
        if (input.stock !== undefined) {
            await releaseRedisLock(lockKey, lockToken);
        }
    }
};
