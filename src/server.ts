import Fastify from 'fastify';
import { AppDataSource } from './config/database.js';

const app = Fastify({
    logger: true,
});

const startServer = async () => {
    try {
        await AppDataSource.initialize();

        app.log.info('PostgreSQL connected successfully');

        await app.listen({
            port: Number(process.env.PORT) || 3000,
            host: '0.0.0.0',
        });
    } catch (error) {
        app.log.error({ err: error }, 'Application startup failed');
        process.exit(1);
    }
};

startServer();
