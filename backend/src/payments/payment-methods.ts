import type { PaymentMethod } from '../domain/index.js';

/** Screen 6.8: QR bank transfer is the only enabled method (D-4, D-10). */
export const PAYMENT_METHODS: PaymentMethod[] = [
  {
    id: 'bank_qr',
    label: 'Chuyển khoản QR ngân hàng',
    description: 'App tự nhận khi tiền về · không phí',
    enabled: true,
    badge: 'Khuyên dùng',
  },
  { id: 'e_wallet', label: 'Ví điện tử', description: 'MoMo, ZaloPay, VNPay', enabled: false, badge: 'Sắp có' },
  { id: 'card', label: 'Thẻ ngân hàng', description: 'Thêm thẻ mới', enabled: false, badge: 'Sắp có' },
  {
    id: 'cash',
    label: 'Tiền mặt tại quán',
    description: 'Trả khi tới lấy túi · cần quán đồng ý',
    enabled: false,
    badge: 'Sắp có',
  },
];
