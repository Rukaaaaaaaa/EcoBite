import { useCallback, useRef, useState, useSyncExternalStore } from 'react';

import { AI_ASSISTANT_GREETING, AI_GREETING, aiAssistantPrompts, aiQuickPrompts } from '@/data/ai';
import { AiServiceError, aiService, type AiErrorKind } from '@/services/ai';
import type { AiMessage } from '@/types/ai';
import { createId } from '@/utils/async';

import { appendChatMessage, getChatConversationId, getChatMessages, resetChatStore, setChatConversationId, subscribeChat } from './chat-store';

/** The last turn that did not get an answer. `text` is what a retry sends again (the user bubble stays, it is not duplicated). */
export interface AiChatFailure {
  kind: AiErrorKind;
  message: string;
  text: string;
  retryAfterSeconds?: number;
}

/**
 * Chat state for the AI Assistant screen. Talks to `aiService`: the real assistant when the app is connected to the
 * backend, the canned mock otherwise (`isReal` tells the screen which, so it never presents mock replies as real).
 */
export function useAiChat() {
  const messages = useSyncExternalStore(subscribeChat, getChatMessages, getChatMessages);
  const [isReplying, setIsReplying] = useState(false);
  const [failure, setFailure] = useState<AiChatFailure | null>(null);
  const inFlight = useRef(false); // a ref, not state: two taps in the same frame must not send twice
  const isReal = aiService.kind === 'backend';

  const run = useCallback(async (text: string, appendUser: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsReplying(true);
    setFailure(null);
    if (appendUser) appendChatMessage({ id: createId('msg'), role: 'user', text, createdAt: new Date().toISOString() });
    try {
      const reply = await aiService.sendMessage({ text, history: getChatMessages(), conversationId: getChatConversationId() });
      if (reply.conversationId) setChatConversationId(reply.conversationId);
      appendChatMessage(reply);
    } catch (error) {
      const known = error instanceof AiServiceError ? error : new AiServiceError('unavailable', 'Trợ lý đang gặp sự cố. Bạn thử lại nhé.');
      // The server no longer has this conversation: its allergies are gone. Never resend into a NEW conversation silently.
      if (known.kind === 'expired') setChatConversationId(undefined);
      setFailure({ kind: known.kind, message: known.message, text, retryAfterSeconds: known.retryAfterSeconds });
    } finally {
      inFlight.current = false;
      setIsReplying(false);
    }
  }, []);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      await run(trimmed, true);
    },
    [run],
  );

  /** Sends the failed text again. Not offered for an expired conversation (the user must restate their constraints). */
  const retry = useCallback(async () => {
    if (!failure || failure.kind === 'expired' || failure.kind === 'unauthorized') return;
    await run(failure.text, false);
  }, [failure, run]);

  /** Forgets the conversation here and, best effort, on the server (with the allergies said in it). */
  const startNewConversation = useCallback(() => {
    const id = getChatConversationId();
    resetChatStore();
    setFailure(null);
    if (id) void aiService.endConversation?.(id);
  }, []);

  return {
    messages,
    isReplying,
    failure,
    send,
    retry,
    startNewConversation,
    isReal,
    greeting: isReal ? AI_ASSISTANT_GREETING : AI_GREETING,
    quickPrompts: isReal ? aiAssistantPrompts : aiQuickPrompts,
  };
}
