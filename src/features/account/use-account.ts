import { useEffect, useMemo, useState } from 'react';

import { useAuth } from '@/features/auth';
import { useOrders } from '@/features/order-history/use-orders';
import { api } from '@/services/api';

import { formatMemberSince, getAccountSummary } from './account-logic';

/** Account screen data: the session profile (auth store), the account's orders and their summary. */
export function useAccount() {
  const { profile, area, account } = useAuth();
  const accountId = account?.id;
  const { orders, status, reload } = useOrders();
  const [memberSince, setMemberSince] = useState<string | null>(null);

  useEffect(() => {
    // Signed out (e.g. right after "Đăng xuất"): there is no one to ask about, and the
    // backend would answer 401.
    if (!accountId) return;
    let cancelled = false;
    api
      .getCurrentUser()
      .then((user) => {
        if (!cancelled) setMemberSince(user.id === accountId ? formatMemberSince(user.memberSince) : null);
      })
      .catch(() => {
        // "Thành viên từ" is optional: the screen works without it.
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const summary = useMemo(() => getAccountSummary(orders), [orders]);
  return { profile, area, memberSince, summary, status, reload };
}
