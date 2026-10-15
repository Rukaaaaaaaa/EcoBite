import type { AiConversation, AiMessage } from '@/types/ai';
import { createId } from '@/utils/async';

/**
 * The AI conversations (module singleton, nothing written to the device). The CURRENT
 * conversation is what the chat screen shows: it stays until the customer starts a new
 * one. Every conversation with a message is in the history list (11.5). Both are kept
 * per account on the server through `aiChatAccountChannel` (D-37), so they are back
 * after a reload or on another device, until the customer deletes them.
 */
let messages: AiMessage[] = [];
let currentId: string | null = null;
let conversations: AiConversation[] = [];
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

export const getChatMessages = (): AiMessage[] => messages;
export const getCurrentConversationId = (): string | null => currentId;
/** The real assistant's server-side id for the open conversation, if it has one. The app never sees or edits that context. */
export const getChatConversationId = (): string | undefined => conversations.find((c) => c.id === currentId)?.assistantConversationId;
/** Remembers the real assistant's conversation id on the open conversation (kept with it in the history and per account). */
export const setChatConversationId = (assistantConversationId: string | undefined) => {
  if (!currentId) return;
  conversations = conversations.map((c) => {
    if (c.id !== currentId) return c;
    const { assistantConversationId: _old, ...rest } = c;
    return assistantConversationId ? { ...rest, assistantConversationId } : rest;
  });
  emit();
};
/** Newest activity first. */
export const getConversations = (): AiConversation[] => conversations;

export const appendChatMessage = (message: AiMessage) => {
  messages = [...messages, message];
  if (!currentId) currentId = createId('conv');
  const previous = conversations.find((c) => c.id === currentId);
  const saved: AiConversation = {
    id: currentId,
    startedAt: previous?.startedAt ?? message.createdAt,
    updatedAt: message.createdAt,
    messages,
    ...(previous?.assistantConversationId ? { assistantConversationId: previous.assistantConversationId } : {}),
  };
  conversations = [saved, ...conversations.filter((c) => c.id !== currentId)].slice(0, MAX_SAVED_CONVERSATIONS);
  emit();
};

/** "+ Hội thoại mới": the current conversation stays in the history, the chat starts empty. */
export const startNewConversation = () => {
  messages = [];
  currentId = null;
  emit();
};

/** Opens a conversation of the history in the chat, to read it or carry on. */
export const openConversation = (id: string): boolean => {
  const found = conversations.find((c) => c.id === id);
  if (!found) return false;
  messages = found.messages;
  currentId = found.id;
  emit();
  return true;
};

/** Deletes conversations from the history; deleting the open one also empties the chat. */
export const deleteConversations = (ids: readonly string[]) => {
  const remove = new Set(ids);
  conversations = conversations.filter((c) => !remove.has(c.id));
  if (currentId && remove.has(currentId)) {
    messages = [];
    currentId = null;
  }
  emit();
};

/** Most conversations / messages kept per account, so the saved copy stays small. */
/** Keeps the saved copy well under the server's 300 kB limit for it. */
export const MAX_SAVED_CONVERSATIONS = 30;
export const MAX_SAVED_MESSAGES = 60;

/** What is kept for the account (D-37): the history and which conversation is open. */
export interface AiChatSnapshot {
  currentId: string | null;
  conversations: AiConversation[];
}

/**
 * The saved copy keeps the latest `MAX_SAVED_MESSAGES` of each conversation; the screen still shows them all this session.
 * It keeps the text only: the real assistant's recommendation cards, warning and notices are left out, both to stay under the
 * server's size limit and because their stock and prices would be stale when the conversation is reopened.
 */
const toSaved = ({ recommendations: _cards, warningText: _warning, notices: _notices, conversationId: _id, ...rest }: AiMessage): AiMessage => rest;

export const getAiChatSnapshot = (): AiChatSnapshot => ({
  currentId,
  conversations: conversations.map((c) => ({ ...c, messages: c.messages.slice(-MAX_SAVED_MESSAGES).map(toSaved) })),
});

const isText = (v: unknown): v is string => typeof v === 'string';

const toMessage = (raw: unknown): AiMessage | null => {
  const m = raw as Partial<AiMessage> | null;
  if (!m || !isText(m.id) || !isText(m.text) || !isText(m.createdAt) || (m.role !== 'user' && m.role !== 'assistant')) return null;
  const suggestions = Array.isArray(m.suggestions) ? m.suggestions.filter((s) => s && isText(s.id) && isText(s.label)) : undefined;
  return { id: m.id, role: m.role, text: m.text, createdAt: m.createdAt, ...(suggestions?.length ? { suggestions } : {}) };
};

/**
 * Loads the account's saved chat (D-37). The value comes from the server, so every
 * field is checked; anything malformed is dropped rather than shown.
 */
export const restoreAiChat = (value: unknown) => {
  const raw = value as Partial<AiChatSnapshot> | null;
  const list = Array.isArray(raw?.conversations) ? raw.conversations : [];
  conversations = list
    .map((c): AiConversation | null => {
      if (!c || !isText(c.id) || !isText(c.startedAt) || !isText(c.updatedAt) || !Array.isArray(c.messages)) return null;
      const kept = c.messages.map(toMessage).filter((m): m is AiMessage => m !== null).slice(-MAX_SAVED_MESSAGES);
      if (kept.length === 0) return null;
      const assistantConversationId = isText(c.assistantConversationId) && c.assistantConversationId ? c.assistantConversationId : undefined;
      return { id: c.id, startedAt: c.startedAt, updatedAt: c.updatedAt, messages: kept, ...(assistantConversationId ? { assistantConversationId } : {}) };
    })
    .filter((c): c is AiConversation => c !== null)
    .slice(0, MAX_SAVED_CONVERSATIONS);
  const open = conversations.find((c) => c.id === raw?.currentId);
  currentId = open ? open.id : null;
  messages = open ? open.messages : [];
  emit();
};

/** Back to a fresh session (tests, logout). */
export const resetChatStore = () => {
  messages = [];
  currentId = null;
  conversations = [];
  emit();
};

export const subscribeChat = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * The AI chat as per-account data (D-37). Plain functions only: the root layout hands it
 * to the account sync, so this module never imports account or auth code.
 */
export const aiChatAccountChannel = {
  name: 'aiConversations',
  read: getAiChatSnapshot,
  write: restoreAiChat,
  reset: resetChatStore,
  subscribe: subscribeChat,
} as const;
