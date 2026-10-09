import type { PaymentMethod, PaymentSession } from '@/types';

import { request, seg } from '../http/client';
import type { MockPaymentScenario, PaymentService } from './types';

/**
 * Payment sessions on the backend. The bank is still simulated there (no real
 * provider); the server applies the outcome to the order itself.
 */
export const httpPaymentService: PaymentService = {
  listPaymentMethods: () => request<PaymentMethod[]>('GET', '/payment-methods'),

  /** Returns the order's open session if there is one, otherwise starts a new one. */
  createPayment: ({ orderId, method = 'bank_qr' }) =>
    request<PaymentSession>('POST', `/orders/${seg(orderId)}/payments`, { method }),

  getPaymentStatus: (paymentId) => request<PaymentSession>('GET', `/payments/${seg(paymentId)}`),

  retryPayment: (paymentId) => request<PaymentSession>('POST', `/payments/${seg(paymentId)}/retry`),
};

/** Dev: how the backend's simulated bank resolves the NEXT sessions. */
export const setBackendPaymentScenario = (scenario: MockPaymentScenario): void => {
  void request('PUT', '/dev/payment-scenario', scenario).catch(() => undefined);
};
