/**
 * AI module types. Deliberately independent of the core ordering types:
 * suggestions reference core entities by id only.
 */

export type AiMessageRole = 'user' | 'assistant';

export interface AiSuggestion {
  id: string;
  label: string;
  /** Loosely coupled reference to a core entity, resolved by the UI layer. */
  target?: { type: 'restaurant' | 'food-bag'; id: string };
  /** Explicit reasons why this was suggested (screen 11.4). */
  reasons?: string[];
}

/**
 * A bag recommended by the REAL assistant. Every value comes from the backend's live catalog record
 * (never from the AI model); the UI opens `/food-bag/[bagId]` for the details.
 */
export interface AiRecommendation {
  bagId: string;
  restaurantId: string;
  name: string;
  restaurantName: string;
  price: number;
  originalPrice: number;
  discountPercent: number;
  left: number;
  pickupLabel: string;
  art: string;
  /** Short lines built from the bag's data. */
  reasons: string[];
  safety: {
    /** Avoided items the restaurant's data explicitly says the bag does not contain. */
    verified: string[];
    /** Avoided items the data cannot settle (shown only for a taste avoidance). */
    unverified: string[];
  };
}

export interface AiMessage {
  id: string;
  role: AiMessageRole;
  text: string;
  createdAt: string;
  /** Mock assistant only: loosely coupled references resolved against a presentation mock. */
  suggestions?: AiSuggestion[];
  /** Real assistant only. */
  conversationId?: string;
  recommendations?: AiRecommendation[];
  /** Appended AFTER the recommendations (health-context sentence from the AI policy). */
  warningText?: string;
  notices?: string[];
}

export interface AiMockResponse {
  /** Lower-case keywords; the first response with a matching keyword wins. */
  keywords: string[];
  text: string;
  suggestions?: AiSuggestion[];
}

export interface AiRequest {
  text: string;
  history: AiMessage[];
  /** Real assistant: omitted on the first message of a conversation. */
  conversationId?: string;
}

/** A saved conversation of this session (history list, screen 11.5). */
export interface AiConversation {
  id: string;
  startedAt: string;
  /** Last message time: the list is sorted and grouped by it. */
  updatedAt: string;
  messages: AiMessage[];
  /** The REAL assistant's server-side conversation (it holds the allergies said in this chat). Absent for the mock. */
  assistantConversationId?: string;
}

/** One row of the conversation history list (screen 11.5). */
export interface AiConversationSummary {
  id: string;
  emoji: string;
  title: string;
  /** Display string, e.g. "17:28" or "10/09". */
  when: string;
  suggestionCount: number;
  group: 'today' | 'earlier';
}
