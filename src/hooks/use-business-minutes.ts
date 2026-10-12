import { useEffect, useState } from 'react';

import { getBusinessMinutes } from '@/utils/clock';

/** How often a screen re-reads the clock. */
const TICK_MS = 15_000;

/**
 * Minutes since midnight in Vietnam time, kept current while the screen is open,
 * so a pickup time disappears as soon as it has passed.
 */
export function useBusinessMinutes(): number {
  const [minutes, setMinutes] = useState(() => getBusinessMinutes());
  useEffect(() => {
    const timer = setInterval(() => setMinutes(getBusinessMinutes()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return minutes;
}
