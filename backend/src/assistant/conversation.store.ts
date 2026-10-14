import { Injectable } from '@nestjs/common';

import type { AiContext } from './assistant.types.js';

export interface StoredConversation {
  userId: string;
  /** The AI's opaque context (allergies live in it). Stored and sent back unmodified; the client never sees or edits it. */
  context: AiContext;
  /** Bag ids shown on the last search turn, in display order: what "cái đầu tiên" refers to. */
  lastShownBagIds: string[];
  updatedAt: number;
}

const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CONVERSATIONS = 5000;

/**
 * Conversation contexts, kept IN MEMORY of this backend process.
 *
 * This is a deliberate MVP choice: persisting them needs the `assistant_conversations` collection
 * (docs/ai-assistant-database.txt), which the database owner has not approved yet, so no collection is created.
 * Consequences: contexts expire after 6 hours and are lost when the backend restarts or a second instance serves the user.
 * A lost context is not unsafe (a new conversation starts with no constraints and the app says so), but the user must repeat an allergy.
 * Swap this class for a database-backed one when the collection exists; `AssistantService` only uses `get`, `save` and `delete`.
 *
 * A conversation id only works for the user who created it: anyone else gets `null` (the same as "not found").
 */
@Injectable()
export class ConversationStore {
  private readonly items = new Map<string, StoredConversation>();

  get(userId: string, conversationId: string, now = Date.now()): StoredConversation | null {
    const item = this.items.get(conversationId);
    if (!item || item.userId !== userId) return null;
    if (now - item.updatedAt > TTL_MS) {
      this.items.delete(conversationId);
      return null;
    }
    return item;
  }

  save(conversationId: string, value: Omit<StoredConversation, 'updatedAt'>, now = Date.now()): void {
    this.items.delete(conversationId); // re-insert keeps the Map in least-recently-updated order
    this.items.set(conversationId, { ...value, updatedAt: now });
    this.prune(now);
  }

  /** Only the owner can delete; returns whether something was removed. */
  delete(userId: string, conversationId: string): boolean {
    const item = this.items.get(conversationId);
    if (!item || item.userId !== userId) return false;
    return this.items.delete(conversationId);
  }

  size(): number {
    return this.items.size;
  }

  private prune(now: number): void {
    for (const [id, item] of this.items) {
      if (now - item.updatedAt > TTL_MS || this.items.size > MAX_CONVERSATIONS) this.items.delete(id);
      else break; // oldest first: the rest is newer
    }
  }
}
