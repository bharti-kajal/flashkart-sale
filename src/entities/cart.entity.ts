
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    OneToMany,
    CreateDateColumn,
    UpdateDateColumn,
    JoinColumn,
    Index,
    Check
} from 'typeorm';

import { User } from './user.entity.js';
import { CartItem } from './cart-item.entity.js';

export enum CartStatus {
    ACTIVE = 'ACTIVE',
    CHECKED_OUT = 'CHECKED_OUT',
    ABANDONED = 'ABANDONED'
}

@Entity('carts')
@Index(['userId', 'status'])
@Index('IDX_carts_guest_status', ['guestId', 'status'])
@Check('CHK_carts_actor', '("user_id" IS NOT NULL) OR ("guest_id" IS NOT NULL)')
export class Cart {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'user_id', type: 'integer', nullable: true })
    userId!: number | null;

    @ManyToOne(() => User, user => user.carts, {
        nullable: true,
        onDelete: 'CASCADE'
    })
    @JoinColumn({ name: 'user_id' })
    user!: User | null;

    @Column({ name: 'guest_id', type: 'varchar', length: 100, nullable: true })
    guestId!: string | null;

    @Column({
        type: 'enum',
        enum: CartStatus,
        default: CartStatus.ACTIVE
    })
    status!: CartStatus;

    @OneToMany(() => CartItem, item => item.cart)
    items!: CartItem[];

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt!: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt!: Date;
}
