
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    OneToMany,
    OneToOne,
    JoinColumn,
    CreateDateColumn,
    UpdateDateColumn,
    Index,
    Unique,
    Check
} from 'typeorm';

import { User } from './user.entity.js';
import { OrderItem } from './order-item.entity.js';
import { Reservation } from './reservation.entity.js';

export enum OrderStatus {
    PENDING = 'PENDING',
    CONFIRMED = 'CONFIRMED',
    FAILED = 'FAILED',
    CANCELLED = 'CANCELLED'
}

@Entity('orders')
@Unique(['userId', 'idempotencyKey'])
@Index(['userId', 'createdAt'])
@Index(['status'])
@Check('"total_amount" >= 0')
export class Order {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'user_id', type: 'integer' })
    userId!: number;

    @ManyToOne(() => User, user => user.orders, {
        onDelete: 'RESTRICT'
    })
    @JoinColumn({ name: 'user_id' })
    user!: User;

    @Column({ name: 'reservation_id', type: 'integer', nullable: true })
    reservationId!: number | null;

    @OneToOne(() => Reservation, {
        nullable: true,
        onDelete: 'RESTRICT'
    })
    @JoinColumn({ name: 'reservation_id' })
    reservation!: Reservation | null;

    @Column({ name: 'idempotency_key', type: 'varchar', length: 128 })
    idempotencyKey!: string;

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

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt!: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt!: Date;
}
