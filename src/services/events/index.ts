import { isBackendEnabled, request } from '../http/client';

import { createEventTracker } from './event-tracker';

export { createEventTracker, makeEventId } from './event-tracker';
export type { TrackInput, TrackedEventType, TrackedSurface } from './event-tracker';

/** The app's tracker: real only when the app talks to the backend (`EXPO_PUBLIC_API_URL`), a no-op on the mocks. */
export const eventTracker = createEventTracker({
  enabled: isBackendEnabled,
  send: (events) => request<unknown>('POST', '/ai-data/events', { events }),
});
