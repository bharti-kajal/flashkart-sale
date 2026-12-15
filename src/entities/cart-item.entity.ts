
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    CreateDateColumn,
    UpdateDateColumn,
    Unique
} from 'typeorm';

import { Cart } from './cart.entity.js';
import { Product } from './product.entity.js';

@Entity('cart_items')
@Unique(['cartId', 'productId'])
export class CartItem {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'cart_id' })
    cartId!: number;

    @ManyToOne(() => Cart, cart => cart.items, {
        onDelete: 'CASCADE'
    })
    @JoinColumn({ name: 'cart_id' })
    cart!: Cart;

    @Column({ name: 'product_id' })
    productId!: number;

    @ManyToOne(() => Product, product => product.cartItems, {
        onDelete: 'RESTRICT'
    })
    @JoinColumn({ name: 'product_id' })
    product!: Product;

    @Column({ type: 'integer', default: 1 })
    quantity!: number;

    @Column({ type: 'decimal', precision: 10, scale: 2 })
    price!: string;

    @CreateDateColumn()
    createdAt!: Date;

    @UpdateDateColumn()
    updatedAt!: Date;
}
