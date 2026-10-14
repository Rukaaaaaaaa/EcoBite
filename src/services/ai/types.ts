import type { AiConversationSummary, AiMessage, AiRequest } from '@/types/ai';

/** Contract for the AI backend. Today: mock. Later: a real AI API. */
export interface AiService {
  /** `mock` = canned keyword replies (no backend configured); `backend` = the real assistant behind the EcoBite API. */
  readonly kind: 'mock' | 'backend';
  /** Returns the assistant reply to the user's message. The real service throws `AiServiceError`. */
  sendMessage(request: AiRequest): Promise<AiMessage>;
  /** Real service: asks the server to forget a conversation (and the allergies said in it). Best effort. */
  endConversation?(conversationId: string): Promise<void>;
  /** Conversation history list (screen 11.5). */
  listConversations(): Promise<AiConversationSummary[]>;
}
