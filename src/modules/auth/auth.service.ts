import bcrypt from 'bcrypt';
import { AppDataSource } from '../../config/database.js';
import { signAccessToken } from '../../middleware/auth.js';
import { AppError } from '../../middleware/error-handler.js';

const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS) || 10;

export interface RegisterInput {
    name: string;
    email: string;
    password: string;
}

export interface LoginInput {
    email: string;
    password: string;
}

export interface AuthResult {
    token: string;
    user: {
        id: number;
        name: string;
        email: string;
        createdAt: string;
    };
}

/**
 * Registers a new user with a bcrypt-hashed password and issues a JWT access token.
 */
export const registerUser = async ({ name, email, password }: RegisterInput): Promise<AuthResult> => {
    const normalizedEmail = email.trim().toLowerCase();
    const existing = (await AppDataSource.query(`SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1`, [
        normalizedEmail,
    ])) as Array<{ id: number }>;

    if (existing.length) {
        throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists.');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const [created] = (await AppDataSource.query(
        `INSERT INTO users (name, email, password)
         VALUES ($1, $2, $3)
         RETURNING id, name, email, created_at AS "createdAt"`,
        [name.trim(), normalizedEmail, passwordHash],
    )) as Array<{ id: number; name: string; email: string; createdAt: Date | string }>;

    const token = signAccessToken({ id: created.id, email: created.email });
    return {
        token,
        user: {
            id: created.id,
            name: created.name,
            email: created.email,
            createdAt: new Date(created.createdAt).toISOString(),
        },
    };
};

/**
 * Authenticates a user by email and password and returns a JWT access token.
 */
export const loginUser = async ({ email, password }: LoginInput): Promise<AuthResult> => {
    const normalizedEmail = email.trim().toLowerCase();
    const rows = (await AppDataSource.query(
        `SELECT id, name, email, password, created_at AS "createdAt"
         FROM users
         WHERE LOWER(email) = $1
         LIMIT 1`,
        [normalizedEmail],
    )) as Array<{ id: number; name: string; email: string; password: string; createdAt: Date | string }>;

    if (!rows.length) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const token = signAccessToken({ id: user.id, email: user.email });
    return {
        token,
        user: {
            id: user.id,
            name: user.name,
            email: user.email,
            createdAt: new Date(user.createdAt).toISOString(),
        },
    };
};

/**
 * Fetches the authenticated user's public profile.
 */
export const getCurrentUser = async (userId: number) => {
    const rows = (await AppDataSource.query(
        `SELECT id, name, email, created_at AS "createdAt"
         FROM users
         WHERE id = $1
         LIMIT 1`,
        [userId],
    )) as Array<{ id: number; name: string; email: string; createdAt: Date | string }>;

    if (!rows.length) {
        throw new AppError(404, 'USER_NOT_FOUND', 'Authenticated user not found.');
    }

    return {
        id: rows[0].id,
        name: rows[0].name,
        email: rows[0].email,
        createdAt: new Date(rows[0].createdAt).toISOString(),
    };
};
