import { ORDER_STATUS_TONE, getOrderStatusLabel } from '@/constants';
import type { OrderState } from '@/types';

import { Badge } from './Badge';

/**
 * Order status pill. Label and tone come from the order-status constants (main sequence + cancelled/expired).
 * With `paymentMethod`, a cash order's `paid` state reads "Đã xác nhận đơn" (D-33).
 */
export function StatusBadge({ status, paymentMethod }: { status: OrderState; paymentMethod?: string }) {
  return <Badge label={getOrderStatusLabel(status, paymentMethod)} tone={ORDER_STATUS_TONE[status]} />;
}
