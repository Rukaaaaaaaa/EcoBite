import type { AiMessage, AiRecommendation } from '@/types/ai';
import { createId } from '@/utils/async';

import { ApiError, request, seg } from '../http/client';

import { AiServiceError } from './errors';
import type { AiService } from './types';

/** The backend waits up to ~6 s for the AI service and again for the safety filter; give up a little later than that. */
const TIMEOUT_MS = 25_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** A recommendation without an id, a name or a numeric price is dropped (never shown half-filled). */
function parseRecommendation(raw: unknown): AiRecommendation | null {
  if (!isObject(raw)) return null;
  const { bagId, restaurantId, name, restaurantName, price, originalPrice, left } = raw;
  if (typeof bagId !== 'string' || typeof name !== 'string' || typeof price !== 'number' || !Number.isFinite(price)) return null;
  const safety = isObject(raw.safety) ? raw.safety : {};
  return {
    bagId,
    restaurantId: typeof restaurantId === 'string' ? restaurantId : '',
    name,
    restaurantName: typeof restaurantName === 'string' ? restaurantName : '',
    price,
    originalPrice: typeof originalPrice === 'number' ? originalPrice : price,
    discountPercent: typeof raw.discountPercent === 'number' ? raw.discountPercent : 0,
    left: typeof left === 'number' ? left : 0,
    pickupLabel: typeof raw.pickupLabel === 'string' ? raw.pickupLabel : '',
    art: typeof raw.art === 'string' ? raw.art : 'rice',
    reasons: strings(raw.reasons),
    safety: { verified: strings(safety.verified), unverified: strings(safety.unverified) },
  };
}

/** Turns the API body into a message; `null` when it is not a usable reply (the caller reports "unavailable"). */
export function parseAssistantReply(raw: unknown): AiMessage | null {
  if (!isObject(raw) || typeof raw.text !== 'string' || !raw.text.trim() || typeof raw.conversationId !== 'string') return null;
  const recommendations = (Array.isArray(raw.recommendations) ? raw.recommendations : [])
    .map(parseRecommendation)
    .filter((r): r is AiRecommendation => r !== null);
  return {
    id: createId('ai'),
    role: 'assistant',
    text: raw.text,
    createdAt: new Date().toISOString(),
    conversationId: raw.conversationId,
    recommendations,
    warningText: typeof raw.warningText === 'string' && raw.warningText ? raw.warningText : undefined,
    notices: strings(raw.notices),
  };
}

export function toServiceError(error: unknown): AiServiceError {
  if (error instanceof AiServiceError) return error;
  if (error instanceof ApiError) {
    if (error.status === 401) return new AiServiceError('unauthorized', 'Phiên đăng nhập đã hết hạn. Bạn hãy đăng nhập lại nhé.');
    if (error.status === 404 && error.code === 'conversation_not_found') {
      return new AiServiceError('expired', 'Cuộc trò chuyện đã hết hạn nên mình không còn nhớ các yêu cầu trước đó (kể cả dị ứng). Bạn nhắn lại giúp mình nhé.');
    }
    if (error.status === 409) return new AiServiceError('busy', 'Mình vẫn đang trả lời tin nhắn trước của bạn.');
    if (error.status === 429) {
      const wait = typeof error.body.retryAfterSeconds === 'number' ? error.body.retryAfterSeconds : undefined;
      return new AiServiceError('rate_limited', 'Bạn nhắn hơi nhanh, thử lại sau ít giây nhé.', wait);
    }
  }
  // 502 assistant_unavailable, other HTTP errors, a dropped connection, a body that is not JSON: all "cannot answer right now".
  return new AiServiceError('unavailable', 'Trợ lý đang gặp sự cố nên mình chưa thể gợi ý lúc này. Bạn thử lại sau một chút nhé.');
}

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AiServiceError('unavailable', 'Trợ lý trả lời quá lâu. Bạn thử lại nhé.')), TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** The real assistant: `POST /api/assistant/message`. The conversation context lives on the server; only its id travels. */
export const httpAiService: AiService = {
  kind: 'backend',

  async sendMessage({ text, conversationId }) {
    try {
      const raw = await withTimeout(request<unknown>('POST', '/assistant/message', { message: text, ...(conversationId ? { conversationId } : {}) }));
      const reply = parseAssistantReply(raw);
      if (!reply) throw new AiServiceError('unavailable', 'Mình nhận được phản hồi không hợp lệ. Bạn thử lại nhé.');
      return reply;
    } catch (error) {
      throw toServiceError(error);
    }
  },

  async endConversation(conversationId) {
    try {
      await request<null>('DELETE', `/assistant/conversations/${seg(conversationId)}`);
    } catch {
      // best effort: the server also expires the conversation by itself
    }
  },

  // The conversation history screen (11.5) is still the placeholder; the server keeps no list yet.
  async listConversations() {
    return [];
  },
};
