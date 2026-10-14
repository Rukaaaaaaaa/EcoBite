import type { AiMessage } from '@/types/ai';

/**
 * Session-level conversation (module singleton, no persistence, resets on reload),
 * so the chat survives leaving and reopening the assistant. Same pattern as the cart store.
 * `conversationId` is the real assistant's server-side conversation (its context holds the allergies
 * the user stated); the app never sees or edits that context.
 */
let messages: AiMessage[] = [];
let conversationId: string | undefined;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

export const getChatMessages = (): AiMessage[] => messages;
export const getChatConversationId = (): string | undefined => conversationId;
export const setChatConversationId = (id: string | undefined) => {
  conversationId = id;
};
export const appendChatMessage = (message: AiMessage) => {
  messages = [...messages, message];
  emit();
};
export const resetChatStore = () => {
  messages = [];
  conversationId = undefined;
  emit();
};
export const subscribeChat = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
