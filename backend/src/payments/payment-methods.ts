import type { PaymentMethod } from '../domain/index.js';

/** Screen 6.8: two methods, both enabled (D-33): QR bank transfer and cash at the restaurant. */
export const PAYMENT_METHODS: PaymentMethod[] = [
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
