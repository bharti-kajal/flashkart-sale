import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Syncs entity schema and seeds a 100-unit flash-sale product plus a test user.
 */
export class SeedFlashSaleData1700000000001 implements MigrationInterface {
    name = 'SeedFlashSaleData1700000000001';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dataSource.synchronize();

        await queryRunner.query(`
            INSERT INTO "products" ("name", "description", "price", "stock", "reserved_stock", "sold_stock")
            SELECT 'FlashKart Lightning Deal Smartphone', 'Limited-edition flash sale product (100 units).', 999.00, 100, 0, 0
            WHERE NOT EXISTS (SELECT 1 FROM "products" WHERE "name" = 'FlashKart Lightning Deal Smartphone');
        `);

        await queryRunner.query(`
            INSERT INTO "users" ("name", "email", "password")
            SELECT 'FlashKart Test User', 'testuser@flashkart.local', '$2b$10$7EqJtq98hPqEX7fNZaFWoO5r7o6q0pJ5f2V8H4lJ6k0v4p2u6H2uG'
            WHERE NOT EXISTS (SELECT 1 FROM "users" WHERE "email" = 'testuser@flashkart.local');
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM "products" WHERE "name" = 'FlashKart Lightning Deal Smartphone';`);
        await queryRunner.query(`DELETE FROM "users" WHERE "email" = 'testuser@flashkart.local';`);
    }
}
