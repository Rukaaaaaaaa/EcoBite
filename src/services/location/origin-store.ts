import type { DistanceOrigin } from '@/utils/geo';

let origin: DistanceOrigin | null = null;
export type GpsStatus = 'idle' | 'locating' | 'ready' | 'denied' | 'unavailable';
let gpsStatus: GpsStatus = 'idle';
const listeners = new Set<() => void>();
export const getDistanceOrigin = () => origin;
export const getGpsStatus = () => gpsStatus;
export const setGpsStatus = (next: GpsStatus) => { if (gpsStatus === next) return; gpsStatus = next; listeners.forEach((listener) => listener()); };
export const subscribeDistanceOrigin = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const setDistanceOrigin = (next: DistanceOrigin | null) => {
  if (JSON.stringify(origin) === JSON.stringify(next)) return;
  origin = next;
  listeners.forEach((listener) => listener());
};
