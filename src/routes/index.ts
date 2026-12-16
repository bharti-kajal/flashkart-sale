import { FastifyInstance } from 'fastify';
import { registerAuthRoutes } from '../modules/auth/auth.routes.js';
import { registerCartRoutes } from '../modules/cart/cart.routes.js';
import { registerOrderRoutes } from '../modules/order/order.routes.js';
import { registerProductRoutes } from '../modules/product/product.routes.js';

/**
 * Centralized application router registering all module routes.
 */
export const registerRoutes = async (app: FastifyInstance): Promise<void> => {
    await app.register(registerAuthRoutes);
    await app.register(registerProductRoutes);
    await app.register(registerCartRoutes);
    await app.register(registerOrderRoutes);
};
