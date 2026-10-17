import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';

import { useAuth } from '@/features/auth';
import { api } from '@/services/api';
import type { Order, RestaurantListing } from '@/types';
import { getFavorites, subscribeFavorites } from './favorites-store';
import { personalizeBags } from './personalized-logic';

const EMPTY_ORDERS: Order[] = [];

export function usePersonalizedBags(listings: readonly RestaurantListing[]) {
  const { account } = useAuth();
  const accountId = account?.id;
  const favorites = useSyncExternalStore(subscribeFavorites, getFavorites, getFavorites);
  const [history, setHistory] = useState<{ accountId: string; orders: Order[] } | null>(null);
  const [historyStatus, setHistoryStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useFocusEffect(useCallback(() => {
    let active = true;
    if (!accountId) return;
    setHistoryStatus('loading');
    void api.listOrders({ userId: accountId }).then((orders) => {
      if (active) { setHistory({ accountId, orders: orders.filter((o) => o.userId === accountId) }); setHistoryStatus('ready'); }
    }).catch(() => { if (active) setHistoryStatus('error'); });
    return () => { active = false; };
  }, [accountId]));
  const items = useMemo(() => personalizeBags(listings, favorites, history && history.accountId === accountId ? history.orders : EMPTY_ORDERS), [listings, favorites, history, accountId]);
  return { items, historyStatus: accountId ? historyStatus : 'ready' };
}
