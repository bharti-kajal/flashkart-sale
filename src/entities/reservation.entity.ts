
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    CreateDateColumn,
    UpdateDateColumn,
    Index,
    Check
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
@Index(['userId', 'status'])
@Index(['userId', 'productId', 'status'])
@Index('IDX_reservations_guest_product_status', ['guestId', 'productId', 'status'])
@Check('"quantity" > 0')
@Check('CHK_reservations_actor', '("user_id" IS NOT NULL) OR ("guest_id" IS NOT NULL)')
export class Reservation {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'user_id', type: 'integer', nullable: true })
    userId!: number | null;

    @ManyToOne(() => User, user => user.reservations, {
        nullable: true,
        onDelete: 'RESTRICT'
    })
    @JoinColumn({ name: 'user_id' })
    user!: User | null;

    @Column({ name: 'guest_id', type: 'varchar', length: 100, nullable: true })
    guestId!: string | null;

    @Column({ name: 'product_id', type: 'integer' })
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

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt!: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt!: Date;
}
