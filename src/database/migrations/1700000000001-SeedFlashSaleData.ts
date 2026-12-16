import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Creates the initial FlashKart schema (v1) with explicit DDL and seeds a
 * 100-unit flash-sale product plus a test user.
 */
export class SeedFlashSaleData1700000000001 implements MigrationInterface {
    name = 'SeedFlashSaleData1700000000001';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            DO $$ BEGIN
                CREATE TYPE "carts_status_enum" AS ENUM ('ACTIVE', 'CHECKED_OUT', 'ABANDONED');
            EXCEPTION WHEN duplicate_object THEN NULL;
            END $$;

            DO $$ BEGIN
                CREATE TYPE "reservations_status_enum" AS ENUM ('PENDING', 'CONFIRMED', 'EXPIRED', 'CANCELLED');
            EXCEPTION WHEN duplicate_object THEN NULL;
            END $$;

            DO $$ BEGIN
                CREATE TYPE "orders_status_enum" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED', 'CANCELLED');
            EXCEPTION WHEN duplicate_object THEN NULL;
            END $$;

            CREATE TABLE IF NOT EXISTS "users" (
                "id" SERIAL NOT NULL,
                "name" character varying(100) NOT NULL,
                "email" character varying(150) NOT NULL,
                "password" character varying(255) NOT NULL,
                "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"),
                CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id")
            );

            CREATE TABLE IF NOT EXISTS "products" (
                "id" SERIAL NOT NULL,
                "name" character varying(150) NOT NULL,
                "description" text,
                "price" numeric(10,2) NOT NULL,
                "stock" integer NOT NULL DEFAULT 0,
                "reserved_stock" integer NOT NULL DEFAULT 0,
                "sold_stock" integer NOT NULL DEFAULT 0,
                "version" integer NOT NULL DEFAULT 1,
                "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT "CHK_90ac64027434b412e08988bcac" CHECK ("price" >= 0),
                CONSTRAINT "CHK_1f5ec29fd762bd3d512d5a0434" CHECK ("stock" >= 0),
                CONSTRAINT "CHK_44314340cd53259dc427088e53" CHECK ("reserved_stock" >= 0),
                CONSTRAINT "CHK_5db3a61f99a07e46fecf19d6ca" CHECK ("sold_stock" >= 0),
                CONSTRAINT "PK_0806c755e0aca124e67c0cf6d7d" PRIMARY KEY ("id")
            );

            CREATE TABLE IF NOT EXISTS "carts" (
                "id" SERIAL NOT NULL,
                "user_id" integer NOT NULL,
                "status" "carts_status_enum" NOT NULL DEFAULT 'ACTIVE',
                "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT "PK_b5f695a59f5ebb50af3c8160816" PRIMARY KEY ("id"),
                CONSTRAINT "FK_2ec1c94a977b940d85a4f498aea" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "IDX_977625e8b50621bfb1c7f3d02b" ON "carts" ("user_id", "status");

            CREATE TABLE IF NOT EXISTS "cart_items" (
                "id" SERIAL NOT NULL,
                "cart_id" integer NOT NULL,
                "product_id" integer NOT NULL,
                "quantity" integer NOT NULL DEFAULT 1,
                "price" numeric(10,2) NOT NULL,
                "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT "CHK_66dd42f2aee15437b7ec8caf99" CHECK ("quantity" > 0),
                CONSTRAINT "CHK_7abebc2916d50430a59e0bc51b" CHECK ("price" >= 0),
                CONSTRAINT "UQ_dba960dbfd8636893d3c7acb18d" UNIQUE ("cart_id", "product_id"),
                CONSTRAINT "PK_6fccf5ec03c172d27a28a82928b" PRIMARY KEY ("id"),
                CONSTRAINT "FK_6385a745d9e12a89b859bb25623" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE CASCADE,
                CONSTRAINT "FK_30e89257a105eab7648a35c7fce" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT
            );
            CREATE INDEX IF NOT EXISTS "IDX_30e89257a105eab7648a35c7fc" ON "cart_items" ("product_id");

            CREATE TABLE IF NOT EXISTS "reservations" (
                "id" SERIAL NOT NULL,
                "user_id" integer NOT NULL,
                "product_id" integer NOT NULL,
                "quantity" integer NOT NULL,
                "status" "reservations_status_enum" NOT NULL DEFAULT 'PENDING',
                "expires_at" TIMESTAMPTZ NOT NULL,
                "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT "CHK_9803a175f45c3cee3e94e4fbaa" CHECK ("quantity" > 0),
                CONSTRAINT "PK_da95cef71b617ac35dc5bcda243" PRIMARY KEY ("id"),
                CONSTRAINT "FK_4af5055a871c46d011345a255a6" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
                CONSTRAINT "FK_48d25c3eba71013de1994839f86" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT
            );
            CREATE INDEX IF NOT EXISTS "IDX_e1a09438e8039c22e2ee63b889" ON "reservations" ("product_id", "status", "expires_at");
            CREATE INDEX IF NOT EXISTS "IDX_5f0e31891d9951bf92fbcb6733" ON "reservations" ("user_id", "status");
            CREATE INDEX IF NOT EXISTS "IDX_c4648b124edf582731b2456641" ON "reservations" ("user_id", "product_id", "status");

            CREATE TABLE IF NOT EXISTS "orders" (
                "id" SERIAL NOT NULL,
                "user_id" integer NOT NULL,
                "reservation_id" integer,
                "idempotency_key" character varying(128) NOT NULL,
                "total_amount" numeric(12,2) NOT NULL,
                "status" "orders_status_enum" NOT NULL DEFAULT 'PENDING',
                "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT "CHK_da3d4de67e1fd47994814eb5ac" CHECK ("total_amount" >= 0),
                CONSTRAINT "REL_45bdd131d3c34179a7b0f37d15" UNIQUE ("reservation_id"),
                CONSTRAINT "UQ_7198248833b8f79e09ffb9138af" UNIQUE ("user_id", "idempotency_key"),
                CONSTRAINT "PK_710e2d4957aa5878dfe94e4ac2f" PRIMARY KEY ("id"),
                CONSTRAINT "FK_a922b820eeef29ac1c6800e826a" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
                CONSTRAINT "FK_45bdd131d3c34179a7b0f37d15b" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE RESTRICT
            );
            CREATE INDEX IF NOT EXISTS "IDX_fbfc1475fc6797244d160068cb" ON "orders" ("user_id", "created_at");
            CREATE INDEX IF NOT EXISTS "IDX_775c9f06fc27ae3ff8fb26f2c4" ON "orders" ("status");

            CREATE TABLE IF NOT EXISTS "order_items" (
                "id" SERIAL NOT NULL,
                "order_id" integer NOT NULL,
                "product_id" integer NOT NULL,
                "quantity" integer NOT NULL,
                "price" numeric(10,2) NOT NULL,
                "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT "CHK_b3b6503b13c66d4e90598ad46d" CHECK ("quantity" > 0),
                CONSTRAINT "CHK_986a3df214527c42bab8bec2cc" CHECK ("price" >= 0),
                CONSTRAINT "UQ_6335813ef19bc35b8d866cc6565" UNIQUE ("order_id", "product_id"),
                CONSTRAINT "PK_005269d8574e6fac0493715c308" PRIMARY KEY ("id"),
                CONSTRAINT "FK_145532db85752b29c57d2b7b1f1" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE,
                CONSTRAINT "FK_9263386c35b6b242540f9493b00" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT
            );
            CREATE INDEX IF NOT EXISTS "IDX_9263386c35b6b242540f9493b0" ON "order_items" ("product_id");
        `);

        await queryRunner.query(`
            INSERT INTO "products" ("name", "description", "price", "stock", "reserved_stock", "sold_stock", "version")
            SELECT 'FlashKart Lightning Deal Smartphone', 'Limited-edition flash sale product (100 units).', 999.00, 100, 0, 0, 1
            WHERE NOT EXISTS (SELECT 1 FROM "products" WHERE "name" = 'FlashKart Lightning Deal Smartphone');
        `);

        await queryRunner.query(`
            INSERT INTO "users" ("name", "email", "password")
            SELECT 'Kajal Bharti', 'kajal@gmail.com', '$2b$10$7EqJtq98hPqEX7fNZaFWoO5r7o6q0pJ5f2V8H4lJ6k0v4p2u6H2uG'
            WHERE NOT EXISTS (SELECT 1 FROM "users" WHERE "email" = 'kajal@gmail.com');
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM "products" WHERE "name" = 'FlashKart Lightning Deal Smartphone';`);
        await queryRunner.query(`DELETE FROM "users" WHERE "email" = 'kajal@gmail.com';`);
        await queryRunner.query(`
            DROP TABLE IF EXISTS "order_items";
            DROP TABLE IF EXISTS "orders";
            DROP TABLE IF EXISTS "reservations";
            DROP TABLE IF EXISTS "cart_items";
            DROP TABLE IF EXISTS "carts";
            DROP TABLE IF EXISTS "products";
            DROP TABLE IF EXISTS "users";
            DROP TYPE IF EXISTS "orders_status_enum";
            DROP TYPE IF EXISTS "reservations_status_enum";
            DROP TYPE IF EXISTS "carts_status_enum";
        `);
    }
}
