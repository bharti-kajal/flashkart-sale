
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    CreateDateColumn,
    UpdateDateColumn,
    Unique,
    Index,
    Check
} from 'typeorm';

import { Cart } from './cart.entity.js';
import { Product } from './product.entity.js';

@Entity('cart_items')
@Unique(['cartId', 'productId'])
@Index(['productId'])
@Check('"quantity" > 0')
@Check('"price" >= 0')
export class CartItem {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ name: 'cart_id', type: 'integer' })
    cartId!: number;

    @ManyToOne(() => Cart, cart => cart.items, {
        onDelete: 'CASCADE'
    })
    @JoinColumn({ name: 'cart_id' })
    cart!: Cart;

    @Column({ name: 'product_id', type: 'integer' })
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

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt!: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt!: Date;
}
