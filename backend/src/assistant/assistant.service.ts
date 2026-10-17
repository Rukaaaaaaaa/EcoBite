import { Injectable, Logger, Optional } from '@nestjs/common';

import { ASSISTANT_ALGO_VERSION } from '../ai-data/ai-data.constants.js';
import { ImpressionsService } from '../ai-data/impressions.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { createId } from '../common/ids.js';
import { DomainError, type FoodBag, toBusinessIso } from '../domain/index.js';
import { AiServiceClient } from './ai-service.client.js';
import { AssistantClock } from './assistant.clock.js';
import type { AssistantRecommendation, AssistantReply } from './assistant.dto.js';
import { type AiContext, type AiMessageResult, AiUnavailableError, type HardConstraints } from './assistant.types.js';
import { type Candidate, isWindowOver, resolveFocus, sameName, searchBags, textHas } from './bag-search.js';
import { ConversationStore } from './conversation.store.js';

const MAX_RECOMMENDATIONS = 5;
const RATE_LIMIT = { perMinute: 20, windowMs: 60_000 };
const STRICT_KINDS = new Set(['allergy', 'medical', 'restriction']);

/** Vietnamese names of the AI's canonical items, for sentences the backend writes itself. Unknown items fall back to the lower-cased code. */
const ITEM_LABEL: Record<string, string> = {
  PEANUT: 'đậu phộng', SEAFOOD: 'hải sản', SHRIMP: 'tôm', SHELLFISH: 'giáp xác', FISH: 'cá', EGG: 'trứng', DAIRY: 'sữa', GLUTEN: 'gluten',
  SPICY: 'đồ cay', BEEF: 'thịt bò', PORK: 'thịt heo', CHICKEN: 'thịt gà', MEAT: 'thịt', SOY: 'đậu nành', TREE_NUT: 'hạt cây', ALCOHOL: 'rượu bia',
  CILANTRO: 'rau mùi', ONION_GARLIC: 'hành tỏi', OILY: 'đồ nhiều dầu', SWEET: 'đồ ngọt', SALTY: 'đồ mặn', SOUR: 'đồ chua', COLD: 'đồ lạnh', RAW: 'đồ sống',
  HARD_CRUNCHY: 'đồ cứng giòn',
};
const label = (item: string): string => ITEM_LABEL[item] ?? item.toLowerCase();
const labels = (items: string[]): string => items.map(label).join(', ');

const FLAG_LABEL: Record<string, string> = { peanut: 'đậu phộng', seafood: 'hải sản', gluten: 'gluten', dairy: 'sữa', egg: 'trứng', spicy: 'cay' };

const money = (n: number): string => `${n.toLocaleString('vi-VN')}đ`;

/**
 * One chat turn: stored context -> AI service -> (when asked) a search of the REAL catalog -> the final safety filter -> a fresh stock check -> the reply.
 *
 * Fail closed: if the AI service, the filter or the catalog fails, nothing is recommended and the stored context is left as it was.
 * The AI never names a bag or a price; every recommendation below is read from the catalog document.
 */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);
  private readonly busy = new Set<string>();
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly ai: AiServiceClient,
    private readonly catalog: CatalogService,
    private readonly store: ConversationStore,
    private readonly clock: AssistantClock,
    /** Records which bags were really shown. Optional: tracking must never be a reason the assistant cannot answer. */
    @Optional() private readonly impressions?: ImpressionsService,
  ) {}

  async handleMessage(userId: string, input: { conversationId?: string; message: string }): Promise<AssistantReply> {
    const now = this.clock.now();
    this.checkRate(userId, now.getTime());

    const existing = input.conversationId ? this.store.get(userId, input.conversationId) : null;
    if (input.conversationId && !existing) throw new DomainError('conversation_not_found', 'Conversation not found or expired', 404);
    const conversationId = input.conversationId ?? createId('cnv');
    if (this.busy.has(conversationId)) throw new DomainError('assistant_busy', 'The previous message is still being answered', 409);

    this.busy.add(conversationId);
    try {
      const result = await this.askAi(input.message, existing?.context ?? null);
      const lastShown = existing?.lastShownBagIds ?? [];
      const turn = await this.resolveTurn(result, lastShown, input.message, now);
      const context: AiContext = turn.searched ? { ...result.context, results_shown: turn.recommendations.length > 0 } : result.context;
      this.store.save(conversationId, { userId, context, lastShownBagIds: turn.searched ? turn.recommendations.map((r) => r.bagId) : lastShown });
      await this.recordImpressions(userId, conversationId, context, turn.recommendations, now);
      return {
        conversationId,
        action: result.responseAction,
        text: turn.text,
        recommendations: turn.recommendations,
        warningText: turn.recommendations.length > 0 ? result.warningText : null,
        notices: result.notices,
      };
    } finally {
      this.busy.delete(conversationId);
    }
  }

  /** The bags the safety filter let through and the user was actually shown. Stores ids and closed-list codes only, never the user's words. */
  private async recordImpressions(userId: string, conversationId: string, context: AiContext, shown: AssistantRecommendation[], now: Date): Promise<void> {
    if (!this.impressions || shown.length === 0) return;
    const turn = Number(context.turn);
    await this.impressions.recordShown({
      userId,
      surface: 'ai_assistant',
      requestId: `${conversationId}:${Number.isInteger(turn) ? turn : now.getTime()}`,
      algoVersion: ASSISTANT_ALGO_VERSION,
      now,
      items: shown.map((r) => ({
        bagId: r.bagId,
        restaurantId: r.restaurantId,
        reasonCodes: ['ai_match', ...(r.safety.verified.length > 0 ? ['allergen_verified'] : []), ...(r.safety.unverified.length > 0 ? ['allergen_unverified'] : [])],
      })),
    });
  }

  /** Forgets a conversation (and the allergies in it). Idempotent. */
  discard(userId: string, conversationId: string): void {
    this.store.delete(userId, conversationId);
  }

  // ------------------------------------------------------------------ one turn

  private async askAi(message: string, context: AiContext | null): Promise<AiMessageResult> {
    try {
      return await this.ai.message(message, context);
    } catch (error) {
      throw this.unavailable(error);
    }
  }

  private async resolveTurn(
    result: AiMessageResult,
    lastShown: string[],
    message: string,
    now: Date,
  ): Promise<{ text: string; recommendations: AssistantRecommendation[]; searched: boolean }> {
    try {
      if (result.needsBackend && result.productQuery) {
        return { text: await this.answerProduct(result, lastShown, message), recommendations: [], searched: false };
      }
      if (result.needsBackend && result.searchQuery && result.hardConstraints) {
        return { ...(await this.search(result, lastShown, now)), searched: true };
      }
    } catch (error) {
      throw this.unavailable(error);
    }
    return { text: result.responseText ?? result.noMatchText, recommendations: [], searched: false };
  }

  private async search(result: AiMessageResult, lastShown: string[], now: Date): Promise<{ text: string; recommendations: AssistantRecommendation[] }> {
    const query = result.searchQuery!;
    const constraints = result.hardConstraints!;
    const [bags, restaurants, areas] = await Promise.all([this.catalog.listFoodBags(), this.catalog.listRestaurants(), this.catalog.listAreas()]);
    const candidates = searchBags(query, {
      bags,
      restaurants: new Map(restaurants.map((r) => [r.id, r])),
      areas: new Map(areas.map((a) => [a.id, a])),
      lastShown,
      nowHm: toBusinessIso(now).slice(11, 16),
    });

    const strict = constraints.avoid.some((item) => STRICT_KINDS.has(constraints.kinds[item] ?? 'avoid'));
    const verdict = candidates.length > 0 ? await this.ai.filter(constraints, candidates.map((c) => c.bag)) : { kept: [], unverified: {} };
    const allowed = new Set(verdict.kept);

    // The ranking above may reorder, never admit: only ids the safety filter kept can be shown. Stock and the pickup window are re-read.
    const recommendations: AssistantRecommendation[] = [];
    for (const candidate of candidates) {
      if (recommendations.length >= MAX_RECOMMENDATIONS) break;
      if (!allowed.has(candidate.bag.id)) continue;
      const fresh = await this.catalog.getFoodBag(candidate.bag.id);
      if (!fresh || !(fresh.left > 0) || isWindowOver(fresh, toBusinessIso(now).slice(11, 16))) continue;
      recommendations.push(this.toRecommendation({ ...candidate, bag: fresh }, query.price, constraints, verdict.unverified[fresh.id] ?? []));
    }

    if (recommendations.length === 0) {
      const removedForSafety = candidates.length > 0 && strict;
      const extra = removedForSafety ? ` Mình đã loại những túi chưa xác minh được an toàn với ${labels(constraints.avoid)} dựa trên thông tin quán cung cấp.` : '';
      return { text: `${result.noMatchText}${extra}`, recommendations: [] };
    }
    return { text: this.successText(recommendations.length, constraints, recommendations), recommendations };
  }

  private successText(count: number, constraints: HardConstraints, recs: AssistantRecommendation[]): string {
    const parts = [`Mình tìm được ${count} túi phù hợp trên EcoBite.`];
    if (constraints.avoid.length > 0) {
      const strict = constraints.avoid.some((item) => STRICT_KINDS.has(constraints.kinds[item] ?? 'avoid'));
      parts.push(
        strict
          ? `Mình chỉ giữ những túi mà thông tin quán cung cấp cho thấy không chứa ${labels(constraints.avoid)}. Bạn vẫn nên xem lại thành phần trước khi đặt.`
          : `Mình đã bỏ những túi có ${labels(constraints.avoid)}.`,
      );
      const unverified = [...new Set(recs.flatMap((r) => r.safety.unverified))];
      if (unverified.length > 0) parts.push(`Một số túi chưa có thông tin về ${labels(unverified)} nên mình ghi chú rõ là chưa xác minh.`);
    }
    return parts.join(' ');
  }

  private toRecommendation(c: Candidate, budget: number | null, constraints: HardConstraints, unverified: string[]): AssistantRecommendation {
    const { bag, restaurant } = c;
    const reasons: string[] = [];
    if (budget !== null && bag.price <= budget) reasons.push(`Giá ${money(bag.price)}, trong ngân sách ${money(budget)}`);
    reasons.push(`Còn ${bag.left} túi, nhận ${bag.pickupWindow.label}`);
    const verified = constraints.avoid.filter((item) => !unverified.includes(item));
    if (verified.length > 0) reasons.push(`Thông tin quán cung cấp cho thấy không chứa ${labels(verified)}`);
    if (unverified.length > 0) reasons.push(`Chưa xác minh được: ${labels(unverified)}`);
    return {
      bagId: bag.id,
      restaurantId: restaurant.id,
      name: bag.name,
      restaurantName: restaurant.name,
      price: bag.price,
      originalPrice: bag.originalPrice,
      discountPercent: bag.originalPrice > 0 ? Math.max(0, Math.round((1 - bag.price / bag.originalPrice) * 100)) : 0,
      left: bag.left,
      pickupLabel: bag.pickupWindow.label,
      art: bag.art,
      reasons,
      safety: { verified, unverified },
    };
  }

  // ------------------------------------------------------------------ "what is in this bag?"

  /** Answers only from the catalog record (`contents`, `allergens`); a missing field is said to be unknown, never guessed. */
  private async answerProduct(result: AiMessageResult, lastShown: string[], message: string): Promise<string> {
    const query = result.productQuery!;
    const bag = await this.findBag(query.focus, lastShown, query.message || message);
    if (!bag) return 'Bạn muốn hỏi về túi nào? Bạn cho mình biết tên túi hoặc chọn một túi mình vừa gợi ý nhé.';

    const contents = Array.isArray(bag.contents) ? bag.contents.filter((c) => c.trim()) : [];
    const flags = bag.allergens && typeof bag.allergens === 'object' ? (bag.allergens as unknown as Record<string, unknown>) : null;
    const contains = flags ? Object.entries(flags).filter(([k, v]) => v === true && FLAG_LABEL[k]).map(([k]) => FLAG_LABEL[k]) : [];
    const maybe = flags ? Object.entries(flags).filter(([k, v]) => v === 'maybe' && FLAG_LABEL[k]).map(([k]) => FLAG_LABEL[k]) : [];
    const absent = flags ? Object.entries(flags).filter(([k, v]) => v === false && FLAG_LABEL[k]).map(([k]) => FLAG_LABEL[k]) : [];

    if (query.topic === 'ingredients') {
      return contents.length > 0
        ? `Theo thông tin quán cung cấp, túi “${bag.name}” gồm: ${contents.join(', ')}.`
        : `Mình chưa có thông tin thành phần của túi “${bag.name}”. Bạn vui lòng xem trong trang chi tiết của túi nhé.`;
    }
    if (!flags || Object.keys(flags).length === 0) return `Mình chưa có thông tin chất gây dị ứng của túi “${bag.name}”, nên chưa thể xác nhận là an toàn.`;
    const lines = [`Thông tin chất gây dị ứng của túi “${bag.name}” theo quán cung cấp:`];
    if (contains.length) lines.push(`Có chứa: ${contains.join(', ')}.`);
    if (maybe.length) lines.push(`Có thể chứa (chưa xác minh): ${maybe.join(', ')}.`);
    if (absent.length) lines.push(`Quán ghi là không chứa: ${absent.join(', ')}.`);
    lines.push('Các chất khác ngoài danh sách này mình chưa có thông tin.');
    return lines.join(' ');
  }

  private async findBag(focus: string | null, lastShown: string[], text: string): Promise<FoodBag | null> {
    const focusId = resolveFocus(focus, lastShown);
    if (focusId) return this.catalog.getFoodBag(focusId);
    const bags = await this.catalog.listFoodBags();
    const named = bags.filter((b) => textHas(text, b.name) || sameName(text, b.name)).sort((a, b) => b.name.length - a.name.length)[0];
    if (named) return named;
    return lastShown.length === 1 ? this.catalog.getFoodBag(lastShown[0]) : null;
  }

  // ------------------------------------------------------------------ guards

  private checkRate(userId: string, now: number): void {
    const stamps = (this.recent.get(userId) ?? []).filter((t) => now - t < RATE_LIMIT.windowMs);
    if (stamps.length >= RATE_LIMIT.perMinute) {
      const retry = Math.ceil((RATE_LIMIT.windowMs - (now - stamps[0])) / 1000);
      throw new DomainError('rate_limited', 'Too many messages, slow down', 429, { retryAfterSeconds: retry });
    }
    stamps.push(now);
    this.recent.set(userId, stamps);
  }

  /** Logs the failure class only (never the message, the context or an allergy) and answers the app with one generic error. */
  private unavailable(error: unknown): DomainError {
    if (error instanceof DomainError) return error;
    const reason = error instanceof AiUnavailableError ? error.reason : 'internal';
    this.logger.warn(`assistant unavailable: ${reason}`);
    return new DomainError('assistant_unavailable', 'The assistant is unavailable, try again later', 502);
  }
}
