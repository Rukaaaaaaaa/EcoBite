import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { useAuth } from '@/features/auth';
import { getFavorites, subscribeFavorites } from '@/features/discovery/favorites-store';
import { personalizationService, type ForYouFeed } from '@/services/personalization';
import type { RestaurantListing } from '@/types';

import { type ForYouCardData, type ForYouMode, neutralForYouCards, resolveForYouCards } from './for-you-logic';
import { createImpressionReporter } from './impression-reporter';

/** A feed older than this is fetched again when Home regains focus (fetching records nothing, so this is only about freshness). */
export const FEED_MAX_AGE_MS = 5 * 60_000;
const FEED_LIMIT = 10;

const favoriteRestaurantsSignature = (): string =>
  [...getFavorites()].filter((key) => key.startsWith('restaurant:')).sort().join(',');

interface Loaded {
  accountId: string | null;
  favorites: string;
  at: number;
  feed: ForYouFeed | null;
  failed: boolean;
}

/**
 * Home's "Dành riêng cho bạn". The BACKEND ranks (`GET /ai-data/recommendations`); this hook only fetches, joins the result with the
 * catalog and reports which cards were really on screen. When the backend cannot answer (mock mode, offline, an error) it falls back to
 * a neutral, unranked list of buyable bags that claims nothing and is never reported.
 *
 * Fetching records nothing. A fetch happens when Home gains focus and there is no feed for this account, the saved restaurants
 * changed, or the feed is older than FEED_MAX_AGE_MS; so opening a bag and coming back does not reshuffle the cards.
 */
export function useForYou(listings: readonly RestaurantListing[]) {
  const { account } = useAuth();
  const accountId = account?.id ?? null;
  const favorites = useSyncExternalStore(subscribeFavorites, favoriteRestaurantsSignature, favoriteRestaurantsSignature);
  const favoritesRef = useRef(favorites);
  useEffect(() => {
    favoritesRef.current = favorites;
  }, [favorites]);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // A feed that belongs to another account is no feed at all.
  const current = loaded && loaded.accountId === accountId ? loaded : null;
  const [focused, setFocused] = useState(false);
  const latest = useRef(0);
  const reporter = useMemo(() => createImpressionReporter({ send: (tokens) => personalizationService.reportShown(tokens) }), []);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    const snapshot = { accountId, favorites: favoritesRef.current, at: Date.now() };
    try {
      const feed = await personalizationService.getForYou(FEED_LIMIT);
      if (mine === latest.current) setLoaded({ ...snapshot, feed, failed: false });
    } catch {
      if (mine === latest.current) setLoaded({ ...snapshot, feed: null, failed: true });
    }
  }, [accountId]);

  // A different customer (or logout) starts with no remembered sightings and no load in flight. Declared before the focus effect on
  // purpose: on mount and on an account change it must run first, or it would cancel the load that effect starts.
  useEffect(() => {
    reporter.reset();
    latest.current += 1;
  }, [accountId, reporter]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      const stale = !current || current.favorites !== favoritesRef.current || Date.now() - current.at > FEED_MAX_AGE_MS;
      if (stale) void load();
      return () => setFocused(false);
      // `current` is read on focus only: refetching whenever it changes would loop.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [accountId, load]),
  );

  const resolved: ForYouCardData[] = useMemo(() => (current?.feed && listings.length > 0 ? resolveForYouCards(current.feed, listings) : []), [current, listings]);
  const usingFeed = resolved.length > 0;
  const cards: ForYouCardData[] = useMemo(() => (usingFeed ? resolved : neutralForYouCards(listings)), [usingFeed, resolved, listings]);
  const mode: ForYouMode = usingFeed ? current!.feed!.mode : 'fallback';
  // Degraded = a backend was expected to rank but did not deliver (an error, or a feed with nothing the catalog can show).
  const degraded = !usingFeed && !!current && (current.failed || (!!current.feed && listings.length > 0));
  const pending = !current;

  /** `bagIds` = the cards on screen right now (empty when none, or when Home is not the screen being looked at). */
  const observeVisible = useCallback(
    (bagIds: readonly string[]) => {
      if (!usingFeed || !focused) return reporter.observe([]);
      const seen = bagIds.flatMap((bagId) => {
        const token = cards.find((c) => c.bag.id === bagId)?.impressionToken;
        return token ? [{ bagId, token }] : [];
      });
      reporter.observe(seen);
    },
    [usingFeed, focused, cards, reporter],
  );

  return { cards, mode, degraded, pending, reload: load, observeVisible, impressionIdFor: reporter.impressionIdFor };
}
