import { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export class AppError extends Error {
    constructor(
        public readonly statusCode: number,
        public readonly code: string,
        message: string,
        public readonly details?: unknown,
    ) {
        super(message);
        this.name = 'AppError';
    }
}

/**
 * Registers a centralized Fastify error handler for AppError, Zod validation,
 * PostgreSQL constraint errors, and unexpected failures.
 */
export const registerErrorHandler = (app: FastifyInstance): void => {
    app.setErrorHandler((error: FastifyError | Error, _req: FastifyRequest, reply: FastifyReply) => {
        if (error instanceof AppError) {
            return reply.status(error.statusCode).send({
                error: { code: error.code, message: error.message, details: error.details },
            });
        }

        if (error instanceof ZodError) {
            return reply.status(400).send({
                error: { code: 'VALIDATION_ERROR', message: 'Invalid request data.', details: error.issues },
            });
        }

        const pgError = error as { code?: string; detail?: string };
        if (pgError.code === '23505') {
            return reply.status(409).send({
                error: { code: 'DUPLICATE_RESOURCE', message: pgError.detail || 'Resource already exists.' },
            });
        }
        if (pgError.code === '23503') {
            return reply.status(404).send({
                error: { code: 'REFERENCE_NOT_FOUND', message: pgError.detail || 'Referenced record not found.' },
            });
        }
        if (pgError.code === '23514') {
            return reply.status(409).send({
                error: { code: 'CONSTRAINT_VIOLATION', message: 'Insufficient stock or invalid quantity.' },
            });
        }

        const statusCode = (error as FastifyError).statusCode ?? 500;
        if (statusCode >= 500) {
            app.log.error({ err: error }, 'Unhandled server error');
        }

        return reply.status(statusCode).send({
            error: {
                code: statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST',
                message: statusCode >= 500 ? 'An unexpected error occurred.' : error.message,
            },
        });
    });
};
