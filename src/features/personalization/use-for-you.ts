import { useCallback, useEffect, useMemo, useState } from 'react';

import { personalizationService, type ForYouFeed } from '@/services/personalization';
import type { RestaurantListing } from '@/types';

import { resolveForYouCards, type ForYouCardData } from './for-you-logic';

/** `disabled` = mock mode (nothing to show). `empty` = the feed answered but no card survives. `error` = could not load: the section stays hidden. */
export type ForYouStatus = 'disabled' | 'loading' | 'ready' | 'empty' | 'error';

/**
 * The "Dành cho bạn" feed for Home. It loads once when Home mounts (each load records what was shown, so it is not refetched on
 * every render) and is joined with the catalog Home already has. Failure is silent for the rest of Home.
 */
export function useForYou(listings: RestaurantListing[]) {
  const [feed, setFeed] = useState<ForYouFeed | null>(null);
  const [status, setStatus] = useState<'loading' | 'done' | 'disabled' | 'error'>('loading');

  const load = useCallback(async () => {
    setStatus('loading');
    try {
      const result = await personalizationService.getForYou();
      setFeed(result);
      setStatus(result === null ? 'disabled' : 'done');
    } catch {
      setFeed(null);
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cards: ForYouCardData[] = useMemo(() => (feed && listings.length > 0 ? resolveForYouCards(feed, listings) : []), [feed, listings]);
  const state: ForYouStatus = status === 'done' ? (listings.length === 0 ? 'loading' : cards.length > 0 ? 'ready' : 'empty') : status;
  return { status: state, mode: feed?.mode ?? 'cold_start', cards, reload: load };
}
