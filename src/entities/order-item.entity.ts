
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    CreateDateColumn,
    Unique
} from 'typeorm';

import { Order } from './order.entity.js';
import { Product } from './product.entity.js';

@Entity('order_items')
@Unique(['orderId', 'productId'])
export class OrderItem {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'order_id' })
    orderId!: number;

    @ManyToOne(() => Order, order => order.items, {
        onDelete: 'CASCADE'
    })
    @JoinColumn({ name: 'order_id' })
    order!: Order;

    @Column({ name: 'product_id' })
    productId!: number;

    @ManyToOne(() => Product, product => product.orderItems, {
        onDelete: 'RESTRICT'
    })
    @JoinColumn({ name: 'product_id' })
    product!: Product;

    @Column({ type: 'integer' })
    quantity!: number;

    @Column({ type: 'decimal', precision: 10, scale: 2 })
    price!: string;

    @CreateDateColumn()
    createdAt!: Date;
}
