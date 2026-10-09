import { isBackendEnabled } from '../http/client';
import { httpPaymentService, setBackendPaymentScenario } from './http-payment';
import { mockPaymentService, setMockPaymentScenario as setLocalPaymentScenario } from './mock-payment';
import type { MockPaymentScenario } from './types';

export type { MockPaymentScenario, PaymentService } from './types';

/**
 * The backend when `EXPO_PUBLIC_API_URL` is set, the in-memory mock otherwise.
 * Either way the bank is simulated: no PayOS/Casso/SePay integration exists yet by design.
 */
export const paymentService = isBackendEnabled ? httpPaymentService : mockPaymentService;

/** Test/dev hook: choose how the next sessions resolve (success/failed/expired), on whichever side runs. */
export const setMockPaymentScenario = (scenario: MockPaymentScenario): void =>
  isBackendEnabled ? setBackendPaymentScenario(scenario) : setLocalPaymentScenario(scenario);
