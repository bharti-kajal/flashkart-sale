import crypto from 'node:crypto';
import { AppError } from '../../middleware/error-handler.js';

export interface PaymentRequest {
    orderId: number;
    userId: number;
    amount: string;
    simulatePaymentFailure?: boolean;
}

export interface PaymentResult {
    transactionId: string;
    status: 'SUCCEEDED';
}

export const paymentGateway = {
    async charge({ simulatePaymentFailure = false }: PaymentRequest): Promise<PaymentResult> {
        if (simulatePaymentFailure) {
            throw new AppError(402, 'PAYMENT_FAILED', 'Payment declined. Order failed and reservation released.');
        }

        return {
            transactionId: `pay_${crypto.randomUUID()}`,
            status: 'SUCCEEDED',
        };
    },
};

/**
 * Executes payment processing outside any database transaction so external network
 * latency never holds PostgreSQL row locks or connection pool slots.
 */
export const processPayment = async (request: PaymentRequest): Promise<PaymentResult> =>
    paymentGateway.charge(request);
