import type { BankTransferDetails, PaymentMethod } from '@/types';

/**
 * Screen 6.8: exactly two methods, both enabled (D-33): QR bank transfer and cash
 * at the restaurant. E-wallet and card are not offered.
 */
export const mockPaymentMethods: PaymentMethod[] = [
  {
    id: 'bank_qr',
    label: 'Chuyển khoản QR ngân hàng',
    description: 'App tự nhận khi tiền về · không phí',
    enabled: true,
    badge: 'Khuyên dùng',
  },
  {
    id: 'cash',
    label: 'Tiền mặt tại quán',
    description: 'Trả khi tới lấy túi · không cần chuyển khoản',
    enabled: true,
    badge: 'Trả tại quán',
  },
];

/** Demo receiving account. Deliberately invalid; never a real account. */
export const mockBankAccount = {
  bank: 'Vietcombank (demo)',
  accountName: 'CTY TNHH ECOBITE',
  accountNumber: '0000 1234 5678',
  isDemo: true,
} as const satisfies Omit<BankTransferDetails, 'transferNote'>;
