
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    OneToMany,
    CreateDateColumn,
    UpdateDateColumn,
    JoinColumn,
    Index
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
export class Cart {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'user_id', type: 'integer' })
    userId!: number;

    @ManyToOne(() => User, user => user.carts, {
        onDelete: 'CASCADE'
    })
    @JoinColumn({ name: 'user_id' })
    user!: User;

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
