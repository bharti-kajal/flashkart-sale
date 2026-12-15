import 'reflect-metadata';
import { AppDataSource } from '../config/database.js';

const action = process.argv[2] || 'run';

const run = async (): Promise<void> => {
    await AppDataSource.initialize();

    try {
        if (action === 'revert') {
            await AppDataSource.undoLastMigration();
            console.log('Last migration reverted.');
        } else {
            const executed = await AppDataSource.runMigrations();
            console.log(`Executed ${executed.length} migration(s).`);
        }
    } finally {
        await AppDataSource.destroy();
    }
};

run().catch((error) => {
    console.error('Migration failed:', error);
    process.exit(1);
});
