import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import { AiServiceClient } from '../assistant/ai-service.client.js';
import { AiUnavailableError } from '../assistant/assistant.types.js';
import { isWindowOver } from '../assistant/bag-search.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { createId } from '../common/ids.js';
import { type UserDoc, Models as DbModels, userIdFilter } from '../database/schemas.js';
import { DomainError, toBusinessIso } from '../domain/index.js';
import { AiDataClock } from './ai-data.clock.js';
import { addDays } from './ai-data.constants.js';
import { ImpressionsService } from './impressions.service.js';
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
  /** Closed list of codes: taste_match, favorite_restaurant, your_area, good_value, explore, cold_start. */
  reasons: string[];
  /** The id the app passes back as `ref.impressionId` on events about this card. */
  impressionId: string;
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
    const [taste, user, recentlyShown] = await Promise.all([
      this.preferences.getFreshTaste(userId, now),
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
    const ranked = rankBags({ candidates, taste, selectedAreaId: user?.selectedAreaId ?? null, recentlyShown, now, userId, limit: query.limit });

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
      };
    });

    // 4. what is returned IS what was shown: record exactly these. A recording failure is swallowed inside the service.
    await this.impressions.recordShown({
      userId,
      surface: 'personalized_feed',
      requestId,
      algoVersion: FEED_ALGO_VERSION,
      now,
      items: items.map((i) => ({ bagId: i.bagId, restaurantId: i.restaurantId, reasonCodes: i.reasons })),
    });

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
}
