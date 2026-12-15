
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    OneToMany,
    JoinColumn,
    CreateDateColumn,
    UpdateDateColumn
} from 'typeorm';

import { User } from './user.entity.js';
import { OrderItem } from './order-item.entity.js';

export enum OrderStatus {
    PENDING = 'PENDING',
    CONFIRMED = 'CONFIRMED',
    CANCELLED = 'CANCELLED'
}

@Entity('orders')
export class Order {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'user_id' })
    userId!: number;

    @ManyToOne(() => User, user => user.orders, {
        onDelete: 'RESTRICT'
    })
    @JoinColumn({ name: 'user_id' })
    user!: User;

    @Column({
        name: 'total_amount',
        type: 'decimal',
        precision: 12,
        scale: 2
    })
    totalAmount!: string;

    @Column({
        type: 'enum',
        enum: OrderStatus,
        default: OrderStatus.PENDING
    })
    status!: OrderStatus;

    @OneToMany(() => OrderItem, item => item.order)
    items!: OrderItem[];

    @CreateDateColumn()
    createdAt!: Date;

    @UpdateDateColumn()
    updatedAt!: Date;
}
