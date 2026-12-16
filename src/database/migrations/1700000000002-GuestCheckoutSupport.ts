import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds guest_id support and makes user_id nullable on carts, reservations,
 * and orders so guests can reserve and check out without authentication.
 */
export class GuestCheckoutSupport1700000000002 implements MigrationInterface {
    name = 'GuestCheckoutSupport1700000000002';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE "carts" ALTER COLUMN "user_id" DROP NOT NULL;
            ALTER TABLE "carts" ADD COLUMN IF NOT EXISTS "guest_id" VARCHAR(100);
            ALTER TABLE "carts" DROP CONSTRAINT IF EXISTS "CHK_carts_actor";
            ALTER TABLE "carts" ADD CONSTRAINT "CHK_carts_actor" CHECK (("user_id" IS NOT NULL) OR ("guest_id" IS NOT NULL));
            CREATE INDEX IF NOT EXISTS "IDX_carts_guest_status" ON "carts" ("guest_id", "status");

            ALTER TABLE "reservations" ALTER COLUMN "user_id" DROP NOT NULL;
            ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "guest_id" VARCHAR(100);
            ALTER TABLE "reservations" DROP CONSTRAINT IF EXISTS "CHK_reservations_actor";
            ALTER TABLE "reservations" ADD CONSTRAINT "CHK_reservations_actor" CHECK (("user_id" IS NOT NULL) OR ("guest_id" IS NOT NULL));
            CREATE INDEX IF NOT EXISTS "IDX_reservations_guest_product_status" ON "reservations" ("guest_id", "product_id", "status");

            ALTER TABLE "orders" ALTER COLUMN "user_id" DROP NOT NULL;
            ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "guest_id" VARCHAR(100);
            ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "CHK_orders_actor";
            ALTER TABLE "orders" ADD CONSTRAINT "CHK_orders_actor" CHECK (("user_id" IS NOT NULL) OR ("guest_id" IS NOT NULL));
            ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "UQ_orders_guest_idempotency";
            ALTER TABLE "orders" ADD CONSTRAINT "UQ_orders_guest_idempotency" UNIQUE ("guest_id", "idempotency_key");
            CREATE INDEX IF NOT EXISTS "IDX_orders_guest_created" ON "orders" ("guest_id", "created_at");
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            DROP INDEX IF EXISTS "IDX_orders_guest_created";
            ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "UQ_orders_guest_idempotency";
            ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "CHK_orders_actor";
            ALTER TABLE "orders" DROP COLUMN IF EXISTS "guest_id";
            ALTER TABLE "orders" ALTER COLUMN "user_id" SET NOT NULL;

            DROP INDEX IF EXISTS "IDX_reservations_guest_product_status";
            ALTER TABLE "reservations" DROP CONSTRAINT IF EXISTS "CHK_reservations_actor";
            ALTER TABLE "reservations" DROP COLUMN IF EXISTS "guest_id";
            ALTER TABLE "reservations" ALTER COLUMN "user_id" SET NOT NULL;

            DROP INDEX IF EXISTS "IDX_carts_guest_status";
            ALTER TABLE "carts" DROP CONSTRAINT IF EXISTS "CHK_carts_actor";
            ALTER TABLE "carts" DROP COLUMN IF EXISTS "guest_id";
            ALTER TABLE "carts" ALTER COLUMN "user_id" SET NOT NULL;
        `);
    }
}
