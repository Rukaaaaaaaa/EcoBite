import { useCallback, useRef, useState, useSyncExternalStore } from 'react';

import { aiPromptCards } from '@/data/ai';
import { AiServiceError, aiService, type AiErrorKind } from '@/services/ai';
import { createId } from '@/utils/async';

import {
  appendChatMessage,
  getChatConversationId,
  getChatMessages,
  setChatConversationId,
  startNewConversation as startNewChat,
  subscribeChat,
} from './chat-store';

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
 * The conversation lives in the session store; no scripted greeting: the chat starts with the customer's first message.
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
      // On `expired` the server has forgotten this conversation (and the allergies said in it). The id is kept on purpose:
      // typing on would fail the same way, so nothing is ever silently sent into a NEW conversation without that context.
      // The customer starts a new conversation (the screen offers it) and restates their constraints.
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

  /** "New conversation": the current one stays in the history, the chat starts empty and any error is cleared. */
  const startNewConversation = useCallback(() => {
    startNewChat();
    setFailure(null);
  }, []);

  return { messages, isReplying, failure, send, retry, startNewConversation, isReal, promptCards: aiPromptCards };
}
