import * as Location from 'expo-location';
import { isBackendEnabled, request } from '../../services/http/client';
import { getDistanceOrigin, setDistanceOrigin, setGpsStatus } from '../../services/location/origin-store';
import { isGeoPoint, type DistanceOrigin } from '../../utils/geo';

let generation = 0;
let stopWatching: (() => void) | undefined;
let fallback: DistanceOrigin | null = null;
let activeAccount: string | null = null;
let gpsAttempt = 0;
const promptedAccounts = new Set<string>();

/** Only GPS from this foreground session is retained; it is never sent to the backend. */
export async function requestCustomerGps(prompt = true): Promise<boolean> {
  const run = generation;
  const attempt = ++gpsAttempt;
  const current = () => run === generation && attempt === gpsAttempt;
  stopWatching?.(); stopWatching = undefined;
  setGpsStatus('locating');
  try {
    let permission = await Location.getForegroundPermissionsAsync();
    const autoPrompt = permission.status === 'undetermined' && permission.canAskAgain !== false && !!activeAccount && !promptedAccounts.has(activeAccount);
    if (current() && !permission.granted && (prompt || autoPrompt)) {
      if (activeAccount) promptedAccounts.add(activeAccount);
      permission = await Location.requestForegroundPermissionsAsync();
    }
    if (!current()) return false;
    if (!permission.granted) { setGpsStatus('denied'); setDistanceOrigin(fallback); return false; }
    const point = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('location_timeout')), 12000)),
    ]);
    if (!current()) return false;
    if (!isGeoPoint(point.coords)) throw new Error('invalid_gps_fix');
    setDistanceOrigin({ point: { latitude: point.coords.latitude, longitude: point.coords.longitude }, source: 'gps', label: 'GPS hiện tại' });
    setGpsStatus('ready');
    try { const subscription = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 50, timeInterval: 30000 }, (location) => {
      if (current() && isGeoPoint(location.coords)) { setDistanceOrigin({ point: { latitude: location.coords.latitude, longitude: location.coords.longitude }, source: 'gps', label: 'GPS hiện tại' }); setGpsStatus('ready'); }
    });
    if (!current()) subscription.remove();
    else stopWatching = () => subscription.remove(); } catch { /* A current GPS fix is still usable if watching is unavailable. */ }
    return true;
  } catch {
    if (current()) { setGpsStatus('unavailable'); setDistanceOrigin(fallback); }
    return false;
  }
}

export async function startCustomerLocation(accountId: string | null, areaId: string | null) {
  generation++;
  const run = generation;
  stopWatching?.(); stopWatching = undefined;
  activeAccount = accountId;
  fallback = null;
  setDistanceOrigin(null);
  if (!accountId || !isBackendEnabled) return;
  const fallbackTask = request<{ point: unknown; source: 'account_area' | 'account_address'; label: string }>('GET', '/location/origin').then((result) => {
    if (run !== generation || accountId !== activeAccount || !isGeoPoint(result.point)) return;
    fallback = { point: result.point, source: result.source, label: result.label };
    // GPS has priority even when the saved-location request finishes later.
    if (getDistanceOrigin()?.source !== 'gps') setDistanceOrigin(fallback);
  }).catch(() => {});
  void areaId; // Changing the selected account area restarts this session in the root hook.
  await Promise.all([fallbackTask, requestCustomerGps(false)]);
}

export function stopCustomerLocation() {
  generation++;
  stopWatching?.(); stopWatching = undefined;
  fallback = null; activeAccount = null;
  setDistanceOrigin(null);
  setGpsStatus('idle');
}
