import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import { AiServiceClient } from '../assistant/ai-service.client.js';
import { AiUnavailableError } from '../assistant/assistant.types.js';
import { isWindowOver } from '../assistant/bag-search.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { appConfig, type AppConfig } from '../config/app.config.js';
import { createId } from '../common/ids.js';
import { type UserDoc, Models as DbModels, userIdFilter } from '../database/schemas.js';
import { DomainError, toBusinessIso } from '../domain/index.js';
import { AiDataClock } from './ai-data.clock.js';
import { addDays, IMPRESSION_DEDUPE_MINUTES } from './ai-data.constants.js';
import { ImpressionsService } from './impressions.service.js';
import { type ImpressionClaim, signImpression, verifyImpression } from './impression-token.js';
import { PreferencesService } from './preferences.service.js';
import { type RecommendationQuery } from './recommendation-query.js';
import { FEED_ALGO_VERSION, type FeedCandidate, rankBags } from './ranking.js';
import { categoryTagsOf } from './taste.js';

export interface RecommendationItem {
  rank: number;
  bagId: string;
  restaurantId: string;
  restaurantName: string;
  name: string;
  price: number;
  originalPrice: number;
  discountPercent: number;
  left: number;
  pickupLabel: string;
  art: string;
  /** Ranking score (0..1), for transparency and tuning. Not a promise about the food. */
  score: number;
  /** Closed list: repeat_purchase (this bag in 2+ paid orders), ordered_bag (in 1), favorite_restaurant (a saved restaurant), ordered_restaurant (a restaurant with a paid order), taste_match, your_area, good_value, explore, cold_start. Each is claimed only when the source data proves it. */
  reasons: string[];
  /** The id the app passes back as `ref.impressionId` on events about this card (it exists only once the card is reported as shown). */
  impressionId: string;
  /** Signed receipt for this card: the app returns it to `POST /ai-data/recommendations/impressions` when the card is really on screen. */
  impressionToken: string;
}

export interface ReportShownResult {
  /** Impressions newly stored by this call. */
  recorded: number;
  /** Every reported card that is now stored (new, or already stored within the dedupe window), with the id to use on taps. */
  items: { bagId: string; impressionId: string }[];
  /** Tokens that were forged, expired, for another user or repeated in the call. */
  rejected: number;
}

export interface RecommendationsResponse {
  requestId: string;
  generatedAt: string;
  algoVersion: string;
  mode: 'personalized' | 'cold_start';
  /** How much history stands behind the taste; null when the list is not personalized. */
  taste: { signalCount: number; computedAt: string } | null;
  /** `applied: true` only when the request named items to avoid and the AI service's safety filter ran. Nothing is claimed otherwise. */
  safety: { applied: boolean; avoid: string[] };
  /** Bags that passed the hard rules (stock, pickup window, budget, safety) before ranking. */
  considered: number;
  items: RecommendationItem[];
}

const RECENT_DAYS = 3;

/**
 * The personalized feed: hard rules first (stock, pickup window, the request's budget, the request's allergens through the AI
 * service's final safety filter), then ranking by taste, then ONE record of what was returned. History never loosens a hard rule.
 */
@Injectable()
export class RecommendationsService {
  constructor(
    private readonly catalog: CatalogService,
    private readonly preferences: PreferencesService,
    private readonly impressions: ImpressionsService,
    private readonly ai: AiServiceClient,
    private readonly clock: AiDataClock,
    @Inject(appConfig.KEY) private readonly config: AppConfig,
    @InjectModel(DbModels.User) private readonly users: Model<UserDoc>,
  ) {}

  async recommend(userId: string, query: RecommendationQuery): Promise<RecommendationsResponse> {
    const now = this.clock.now();
    const nowHm = toBusinessIso(now).slice(11, 16);
    const [bags, restaurants] = await Promise.all([this.catalog.listFoodBags(), this.catalog.listRestaurants()]);
    const restaurantById = new Map(restaurants.map((r) => [r.id, r]));

    // 1. hard rules, from the live catalog
    let eligible = bags.filter(
      (b) => restaurantById.has(b.restaurantId) && b.left > 0 && !isWindowOver(b, nowHm) && (query.maxPrice === null || b.price <= query.maxPrice),
    );

    // 2. the request's allergens: the AI service's final filter decides; if it cannot answer, nothing is shown (fail closed)
    if (query.avoid.length > 0 && eligible.length > 0) {
      try {
        const verdict = await this.ai.filter(
          { avoid: query.avoid, kinds: Object.fromEntries(query.avoid.map((item) => [item, 'allergy'])), diet: [], block_all: false },
          eligible,
        );
        const kept = new Set(verdict.kept);
        eligible = eligible.filter((b) => kept.has(b.id));
      } catch (error) {
        if (error instanceof AiUnavailableError) throw new DomainError('recommendations_unavailable', 'The safety check is unavailable, so nothing is recommended', 502);
        throw error;
      }
    }

    // 3. rank by what we know about this user (soft signals only)
    const [taste, history, user, recentlyShown] = await Promise.all([
      this.preferences.getFreshTaste(userId, now),
      this.preferences.getHistoryFacts(userId),
      this.users.findOne(userIdFilter(userId)).select('selectedAreaId').lean(),
      this.impressions.recentlyShown(userId, 'personalized_feed', addDays(now, -RECENT_DAYS)),
    ]);
    const candidates: FeedCandidate[] = eligible.map((b) => ({
      id: b.id,
      restaurantId: b.restaurantId,
      restaurantAreaId: restaurantById.get(b.restaurantId)?.areaId ?? null,
      price: b.price,
      originalPrice: b.originalPrice,
      left: b.left,
      categoryTags: categoryTagsOf(b),
    }));
    const ranked = rankBags({ candidates, taste, history, selectedAreaId: user?.selectedAreaId ?? null, recentlyShown, now, userId, limit: query.limit });

    const requestId = createId('rec');
    const byId = new Map(eligible.map((b) => [b.id, b]));
    const items: RecommendationItem[] = ranked.items.map((r) => {
      const bag = byId.get(r.bagId)!;
      return {
        rank: r.rank,
        bagId: bag.id,
        restaurantId: bag.restaurantId,
        restaurantName: restaurantById.get(bag.restaurantId)!.name,
        name: bag.name,
        price: bag.price,
        originalPrice: bag.originalPrice,
        discountPercent: bag.originalPrice > 0 ? Math.max(0, Math.round((1 - bag.price / bag.originalPrice) * 100)) : 0,
        left: bag.left,
        pickupLabel: bag.pickupWindow.label,
        art: bag.art,
        score: r.score,
        reasons: r.reasons,
        impressionId: `personalized_feed:${requestId}:${bag.id}`,
        impressionToken: signImpression(
          { userId, requestId, bagId: bag.id, restaurantId: bag.restaurantId, position: r.rank, algoVersion: FEED_ALGO_VERSION, reasons: r.reasons, issuedAt: now.getTime() },
          this.config.jwtSecret,
        ),
      };
    });

    // 4. NOTHING is recorded here: a list that was merely fetched has not been shown. See `reportShown`.

    return {
      requestId,
      generatedAt: now.toISOString(),
      algoVersion: FEED_ALGO_VERSION,
      mode: ranked.mode,
      taste: ranked.mode === 'personalized' && taste ? { signalCount: taste.signalCount, computedAt: new Date(taste.computedAt).toISOString() } : null,
      safety: { applied: query.avoid.length > 0, avoid: query.avoid },
      considered: ranked.considered,
      items,
    };
  }

  /**
   * Records the cards the app says were really on screen. Each token must be genuine, unexpired and issued to THIS user, so a client
   * can neither invent a card nor report another user's. A bag already recorded for this user within IMPRESSION_DEDUPE_MINUTES is not
   * recorded again (a re-render or a return to Home is the same sighting); its existing id is returned for the tap. Pure bookkeeping:
   * it never changes a ranking by itself, only what the next feed's repeat penalty can see.
   */
  async reportShown(userId: string, tokens: unknown[]): Promise<ReportShownResult> {
    const now = this.clock.now();
    const claims = new Map<string, ImpressionClaim>();
    for (const token of tokens) {
      const claim = verifyImpression(token, this.config.jwtSecret, now);
      if (claim && claim.userId === userId && !claims.has(claim.bagId)) claims.set(claim.bagId, claim);
    }
    const rejected = tokens.length - claims.size;
    const since = new Date(now.getTime() - IMPRESSION_DEDUPE_MINUTES * 60_000);
    const alreadyShown = await this.impressions.latestShown(userId, 'personalized_feed', [...claims.keys()], since);

    const byRequest = new Map<string, ImpressionClaim[]>();
    for (const claim of claims.values()) {
      if (alreadyShown.has(claim.bagId)) continue;
      byRequest.set(claim.requestId, [...(byRequest.get(claim.requestId) ?? []), claim]);
    }
    let recorded = 0;
    for (const [requestId, group] of byRequest) {
      recorded += await this.impressions.recordShown({
        userId,
        surface: 'personalized_feed',
        requestId,
        algoVersion: group[0].algoVersion,
        now,
        items: group.map((c) => ({ bagId: c.bagId, restaurantId: c.restaurantId, position: c.position, reasonCodes: c.reasons })),
      });
    }

    const wanted = [...claims.values()].map((c) => ({ bagId: c.bagId, impressionId: alreadyShown.get(c.bagId)?.id ?? `personalized_feed:${c.requestId}:${c.bagId}` }));
    const stored = await this.impressions.existingIds(wanted.map((w) => w.impressionId));
    return { recorded, items: wanted.filter((w) => stored.has(w.impressionId)), rejected };
  }
}
