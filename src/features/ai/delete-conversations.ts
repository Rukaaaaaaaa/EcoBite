import { aiService } from '@/services/ai';

import { deleteConversations as deleteFromHistory, getConversations } from './chat-store';

/**
 * Deletes conversations from the history and, best effort, asks the real assistant to forget them on the server
 * (with the allergies said in them). The history screen uses this; the store itself never talks to a service.
 */
export const deleteConversations = (ids: readonly string[]) => {
  const remove = new Set(ids);
  const serverIds = getConversations()
    .filter((c) => remove.has(c.id))
    .map((c) => c.assistantConversationId)
    .filter((id): id is string => !!id);
  deleteFromHistory(ids);
  for (const id of serverIds) void aiService.endConversation?.(id);
};
