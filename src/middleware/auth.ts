import { FastifyReply, FastifyRequest } from 'fastify';
import jwt from 'jsonwebtoken';
import { AppError } from './error-handler.js';

export interface AuthenticatedUser {
    id: number;
    email: string;
}

declare module 'fastify' {
    interface FastifyRequest {
        user?: AuthenticatedUser;
    }
}

const getJwtSecret = (): string => {
    const secret = process.env.JWT_SECRET?.trim();
    if (secret) return secret;
    if (process.env.NODE_ENV === 'production') {
        throw new Error('JWT_SECRET environment variable must be set in production.');
    }
    return 'flashkart-dev-jwt-secret-change-me';
};

/**
 * Signs a JWT access token containing the authenticated user's id and email.
 */
export const signAccessToken = (user: AuthenticatedUser): string => {
    const expiresIn = (process.env.JWT_EXPIRES_IN || '1d') as jwt.SignOptions['expiresIn'];
    return jwt.sign({ sub: String(user.id), email: user.email }, getJwtSecret(), { expiresIn });
};

/**
 * Verifies a Bearer JWT and returns the authenticated user identity.
 */
export const verifyAccessToken = (token: string): AuthenticatedUser => {
    try {
        const decoded = jwt.verify(token, getJwtSecret()) as jwt.JwtPayload;
        const id = Number(decoded.sub);
        const email = typeof decoded.email === 'string' ? decoded.email : '';
        if (!Number.isInteger(id) || id <= 0 || !email) {
            throw new AppError(401, 'INVALID_TOKEN', 'Invalid authentication token payload.');
        }
        return { id, email };
    } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token.');
    }
};

/**
 * Fastify preHandler that requires a valid Bearer JWT and sets `request.user`.
 */
export const requireAuth = async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid Authorization Bearer token.');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is empty.');
    }

    request.user = verifyAccessToken(token);
};
