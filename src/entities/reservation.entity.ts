
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    CreateDateColumn,
    UpdateDateColumn,
    Index
} from 'typeorm';

import { User } from './user.entity.js';
import { Product } from './product.entity.js';

export enum ReservationStatus {
    PENDING = 'PENDING',
    CONFIRMED = 'CONFIRMED',
    EXPIRED = 'EXPIRED',
    CANCELLED = 'CANCELLED'
}

@Entity('reservations')
@Index(['productId', 'status', 'expiresAt'])
export class Reservation {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'user_id' })
    userId!: number;

    @ManyToOne(() => User, user => user.reservations, {
        onDelete: 'RESTRICT'
    })
    @JoinColumn({ name: 'user_id' })
    user!: User;

    @Column({ name: 'product_id' })
    productId!: number;

    @ManyToOne(() => Product, product => product.reservations, {
        onDelete: 'RESTRICT'
    })
    @JoinColumn({ name: 'product_id' })
    product!: Product;

    @Column({ type: 'integer' })
    quantity!: number;

    @Column({
        type: 'enum',
        enum: ReservationStatus,
        default: ReservationStatus.PENDING
    })
    status!: ReservationStatus;

    @Column({ name: 'expires_at', type: 'timestamptz' })
    expiresAt!: Date;

    @CreateDateColumn()
    createdAt!: Date;

    @UpdateDateColumn()
    updatedAt!: Date;
}
