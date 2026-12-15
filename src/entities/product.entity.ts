
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    OneToMany,
    Check,
    VersionColumn
} from 'typeorm';

import { CartItem } from './cart-item.entity.js';
import { Reservation } from './reservation.entity.js';
import { OrderItem } from './order-item.entity.js';

@Entity('products')
@Check('"price" >= 0')
@Check('"stock" >= 0')
@Check('"reserved_stock" >= 0')
@Check('"sold_stock" >= 0')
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

    @Column({ name: 'reserved_stock', type: 'integer', default: 0 })
    reservedStock!: number;

    @Column({ name: 'sold_stock', type: 'integer', default: 0 })
    soldStock!: number;

    @VersionColumn({ default: 1 })
    version!: number;

    @OneToMany(() => CartItem, item => item.product)
    cartItems!: CartItem[];

    @OneToMany(() => Reservation, reservation => reservation.product)
    reservations!: Reservation[];

    @OneToMany(() => OrderItem, item => item.product)
    orderItems!: OrderItem[];

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt!: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt!: Date;
}
