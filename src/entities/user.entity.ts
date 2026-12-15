
import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    OneToMany
} from 'typeorm';

import { Cart } from './cart.entity.js';
import { Order } from './order.entity.js';
import { Reservation } from './reservation.entity.js';

@Entity('users')
export class User {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 100 })
    name!: string;

    @Column({ type: 'varchar', length: 150, unique: true })
    email!: string;

    @Column({ type: 'varchar', length: 255 })
    password!: string;

    @OneToMany(() => Cart, cart => cart.user)
    carts!: Cart[];

    @OneToMany(() => Order, order => order.user)
    orders!: Order[];

    @OneToMany(() => Reservation, reservation => reservation.user)
    reservations!: Reservation[];

    @CreateDateColumn()
    createdAt!: Date;

    @UpdateDateColumn()
    updatedAt!: Date;
}
