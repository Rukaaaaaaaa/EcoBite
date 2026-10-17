import { useSyncExternalStore } from 'react';
import { getDistanceOrigin, getGpsStatus, subscribeDistanceOrigin } from '@/services/location/origin-store';

export const useDistanceOrigin = () => useSyncExternalStore(subscribeDistanceOrigin, getDistanceOrigin, getDistanceOrigin);
export const useGpsStatus = () => useSyncExternalStore(subscribeDistanceOrigin, getGpsStatus, getGpsStatus);
