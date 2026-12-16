import 'reflect-metadata';
import { buildApp } from './app.js';
import { AppDataSource } from './config/database.js';
import { connectRedis, disconnectRedis } from './config/redis.js';
import { startReservationExpirySweeper, warmProductStockCache } from './modules/reservation/reservation.service.js';

const startServer = async (): Promise<void> => {
    let stopSweeper: (() => void) | undefined;

    try {
        await AppDataSource.initialize();
        await AppDataSource.runMigrations();
        await connectRedis();
        await warmProductStockCache();
        stopSweeper = startReservationExpirySweeper(5000);

        const app = await buildApp();

        const shutdown = async (signal: string): Promise<void> => {
            app.log.info(`Received ${signal}, shutting down...`);
            stopSweeper?.();
            await app.close();
            await disconnectRedis();
            if (AppDataSource.isInitialized) await AppDataSource.destroy();
            process.exit(0);
        };

        process.once('SIGINT', () => void shutdown('SIGINT'));
        process.once('SIGTERM', () => void shutdown('SIGTERM'));

        await app.listen({ port: Number(process.env.PORT) || 3000, host: '0.0.0.0' });
    } catch (error) {
        stopSweeper?.();
        console.error('Application startup failed:', error);
        process.exit(1);
    }
};

void startServer();
