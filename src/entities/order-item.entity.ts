
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    CreateDateColumn,
    Unique,
    Index,
    Check
} from 'typeorm';

import { Order } from './order.entity.js';
import { Product } from './product.entity.js';

@Entity('order_items')
@Unique(['orderId', 'productId'])
@Index(['productId'])
@Check('"quantity" > 0')
@Check('"price" >= 0')
export class OrderItem {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'order_id', type: 'integer' })
    orderId!: number;

    @ManyToOne(() => Order, order => order.items, {
        onDelete: 'CASCADE'
    })
    @JoinColumn({ name: 'order_id' })
    order!: Order;

    @Column({ name: 'product_id', type: 'integer' })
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

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt!: Date;
}
