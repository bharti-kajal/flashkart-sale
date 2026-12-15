
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    OneToMany
} from 'typeorm';

import { CartItem } from './cart-item.entity.js';
import { Reservation } from './reservation.entity.js';
import { OrderItem } from './order-item.entity.js';

@Entity('products')
export class Product {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 150 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    description!: string | null;

    @Column({ type: 'decimal', precision: 10, scale: 2 })
    price!: string;

    @Column({ type: 'integer', default: 0 })
    stock!: number;

    @OneToMany(() => CartItem, item => item.product)
    cartItems!: CartItem[];

    @OneToMany(() => Reservation, reservation => reservation.product)
    reservations!: Reservation[];

    @OneToMany(() => OrderItem, item => item.product)
    orderItems!: OrderItem[];

    @CreateDateColumn()
    createdAt!: Date;

    @UpdateDateColumn()
    updatedAt!: Date;
}
