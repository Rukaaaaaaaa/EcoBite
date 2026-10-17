import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sensor = vi.hoisted(() => ({
  permission: vi.fn(),
  prompt: vi.fn(),
  position: vi.fn(),
  watch: vi.fn(),
  request: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: sensor.permission,
  requestForegroundPermissionsAsync: sensor.prompt,
  getCurrentPositionAsync: sensor.position,
  watchPositionAsync: sensor.watch,
}));
vi.mock('../../src/services/http/client', () => ({
  isBackendEnabled: true,
  request: sensor.request,
}));
import {
  startCustomerLocation,
  stopCustomerLocation,
  requestCustomerGps,
} from '../../src/features/location/customer-location';
import { getDistanceOrigin } from '../../src/services/location/origin-store';

describe('Customer GPS and saved-location priority', () => {
  const fallback = {
    point: { latitude: 21, longitude: 105 },
    source: 'account_address',
    label: 'Saved address',
  };
  beforeEach(() => {
    stopCustomerLocation();
    vi.resetAllMocks();
    sensor.permission.mockResolvedValue({ granted: false });
    sensor.prompt.mockResolvedValue({ granted: true });
    sensor.request.mockResolvedValue(fallback);
    sensor.position.mockResolvedValue({
      coords: { latitude: 22, longitude: 106 },
    });
    sensor.watch.mockResolvedValue({ remove: sensor.remove });
  });
  afterEach(() => {
    stopCustomerLocation();
    vi.useRealTimers();
  });
  it('uses saved location after GPS denial without prompting automatically', async () => {
    await startCustomerLocation('account1', 'area1');
    expect(getDistanceOrigin()).toEqual(fallback);
    expect(sensor.prompt).not.toHaveBeenCalled();
  });
  it('keeps GPS when a slower saved-location response arrives later', async () => {
    let resolve!: (value: typeof fallback) => void;
    sensor.request.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    sensor.permission.mockResolvedValue({ granted: true });
    const task = startCustomerLocation('account1', 'area1');
    await vi.waitFor(() => expect(getDistanceOrigin()?.source).toBe('gps'));
    resolve(fallback);
    await task;
    expect(getDistanceOrigin()?.source).toBe('gps');
    expect(getDistanceOrigin()?.point.latitude).toBe(22);
  });
  it('automatically requests undetermined permission and updates distances after movement', async () => {
    sensor.permission.mockResolvedValue({
      granted: false,
      status: 'undetermined',
      canAskAgain: true,
    });
    let moved!: (value: {
      coords: { latitude: number; longitude: number };
    }) => void;
    sensor.watch.mockImplementation(async (_options, callback) => {
      moved = callback;
      return { remove: sensor.remove };
    });
    await startCustomerLocation('auto-permission-account', 'area1');
    expect(sensor.prompt).toHaveBeenCalledOnce();
    expect(getDistanceOrigin()?.source).toBe('gps');
    moved({ coords: { latitude: 22.01, longitude: 106.01 } });
    expect(getDistanceOrigin()?.point).toEqual({
      latitude: 22.01,
      longitude: 106.01,
    });
  });
  it('does not repeatedly auto-prompt after a denied automatic request', async () => {
    sensor.permission.mockResolvedValue({
      granted: false,
      status: 'undetermined',
      canAskAgain: true,
    });
    sensor.prompt.mockResolvedValue({ granted: false });
    await startCustomerLocation('denied-auto-account', 'area1');
    await startCustomerLocation('denied-auto-account', 'area1');
    expect(sensor.prompt).toHaveBeenCalledOnce();
    expect(getDistanceOrigin()).toEqual(fallback);
  });
  it('falls back when GPS services fail', async () => {
    sensor.permission.mockResolvedValue({ granted: true });
    sensor.position.mockRejectedValue(new Error('gps_disabled'));
    await startCustomerLocation('account1', 'area1');
    expect(getDistanceOrigin()).toEqual(fallback);
  });
  it('times out slow GPS and retains the saved origin', async () => {
    vi.useFakeTimers();
    sensor.permission.mockResolvedValue({ granted: true });
    sensor.position.mockReturnValue(new Promise(() => {}));
    const task = startCustomerLocation('account1', 'area1');
    await vi.advanceTimersByTimeAsync(12001);
    await task;
    expect(getDistanceOrigin()).toEqual(fallback);
  });
  it('does not restore the previous account origin after logout', async () => {
    let resolve!: (value: typeof fallback) => void;
    sensor.request.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const task = startCustomerLocation('account1', 'area1');
    stopCustomerLocation();
    resolve(fallback);
    await task;
    expect(getDistanceOrigin()).toBeNull();
  });
  it('allows explicit GPS permission and removes the foreground watcher on stop', async () => {
    await startCustomerLocation('account1', 'area1');
    expect(await requestCustomerGps()).toBe(true);
    expect(sensor.prompt).toHaveBeenCalledOnce();
    expect(getDistanceOrigin()?.source).toBe('gps');
    stopCustomerLocation();
    expect(sensor.remove).toHaveBeenCalledOnce();
  });
});
