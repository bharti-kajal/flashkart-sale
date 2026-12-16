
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
@Unique('UQ_orders_guest_idempotency', ['guestId', 'idempotencyKey'])
@Index(['userId', 'createdAt'])
@Index('IDX_orders_guest_created', ['guestId', 'createdAt'])
@Index(['status'])
@Check('"total_amount" >= 0')
@Check('CHK_orders_actor', '("user_id" IS NOT NULL) OR ("guest_id" IS NOT NULL)')
export class Order {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'user_id', type: 'integer', nullable: true })
    userId!: number | null;

    @ManyToOne(() => User, user => user.orders, {
        nullable: true,
        onDelete: 'RESTRICT'
    })
    @JoinColumn({ name: 'user_id' })
    user!: User | null;

    @Column({ name: 'guest_id', type: 'varchar', length: 100, nullable: true })
    guestId!: string | null;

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
