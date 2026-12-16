import 'reflect-metadata';
import { DataSource } from 'typeorm';
import dotenv from 'dotenv';
import { User } from '../entities/user.entity.js';
import { Product } from '../entities/product.entity.js';
import { Cart } from '../entities/cart.entity.js';
import { CartItem } from '../entities/cart-item.entity.js';
import { Reservation } from '../entities/reservation.entity.js';
import { Order } from '../entities/order.entity.js';
import { OrderItem } from '../entities/order-item.entity.js';
import { SeedFlashSaleData1700000000001 } from '../database/migrations/1700000000001-SeedFlashSaleData.js';
import { GuestCheckoutSupport1700000000002 } from '../database/migrations/1700000000002-GuestCheckoutSupport.js';

dotenv.config();

export const AppDataSource = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    username: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,

    synchronize: false,
    logging: process.env.NODE_ENV === 'development',

    extra: {
        max: Number(process.env.DB_POOL_MAX) || 20,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
    },

    entities: [
        User,
        Product,
        Cart,
        CartItem,
        Reservation,
        Order,
        OrderItem,
    ],

    migrations: [SeedFlashSaleData1700000000001, GuestCheckoutSupport1700000000002],
});