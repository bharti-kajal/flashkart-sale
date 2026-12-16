import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { getCurrentUser, loginUser, registerUser } from './auth.service.js';

const registerBodySchema = z.object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(150),
    password: z.string().min(6).max(128),
});

const loginBodySchema = z.object({
    email: z.string().trim().email().max(150),
    password: z.string().min(1).max(128),
});

export const registerAuthRoutes = async (app: FastifyInstance): Promise<void> => {
    app.post(
        '/auth/register',
        {
            schema: {
                tags: ['Auth'],
                summary: 'Register a new customer account and receive a JWT access token',
                body: {
                    type: 'object',
                    required: ['name', 'email', 'password'],
                    properties: {
                        name: { type: 'string', minLength: 2, maxLength: 100 },
                        email: { type: 'string', format: 'email', maxLength: 150 },
                        password: { type: 'string', minLength: 6, maxLength: 128 },
                    },
                },
            },
        },
        async (request, reply) => {
            const body = registerBodySchema.parse(request.body);
            const result = await registerUser(body);
            return reply.status(201).send({
                message: 'User registered successfully.',
                data: result,
            });
        },
    );

    app.post(
        '/auth/login',
        {
            schema: {
                tags: ['Auth'],
                summary: 'Authenticate with email and password to receive a JWT access token',
                body: {
                    type: 'object',
                    required: ['email', 'password'],
                    properties: {
                        email: { type: 'string', format: 'email', maxLength: 150 },
                        password: { type: 'string', minLength: 1, maxLength: 128 },
                    },
                },
            },
        },
        async (request, reply) => {
            const body = loginBodySchema.parse(request.body);
            const result = await loginUser(body);
            return reply.status(200).send({
                message: 'Login successful.',
                data: result,
            });
        },
    );

    app.get(
        '/auth/me',
        {
            preHandler: [requireAuth],
            schema: {
                tags: ['Auth'],
                summary: 'Get the currently authenticated user profile',
                security: [{ bearerAuth: [] }],
            },
        },
        async (request, reply) => {
            const user = await getCurrentUser(request.user!.id);
            return reply.status(200).send({ data: user });
        },
    );
};
