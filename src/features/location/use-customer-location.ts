import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@/features/auth/use-auth';
import { startCustomerLocation, stopCustomerLocation } from './customer-location';

export function useCustomerLocation() {
  const { account, area } = useAuth();
  useEffect(() => {
    void startCustomerLocation(account?.id ?? null, area?.id ?? null);
    let backgrounded = false;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && backgrounded) { backgrounded = false; void startCustomerLocation(account?.id ?? null, area?.id ?? null); }
      else if (state === 'background') { backgrounded = true; stopCustomerLocation(); }
    });
    return () => { subscription.remove(); stopCustomerLocation(); };
  }, [account?.id, area?.id]);
}
