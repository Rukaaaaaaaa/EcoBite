import { useSyncExternalStore } from 'react';

import type { AiConversation } from '@/types/ai';

import { getConversations, subscribeChat } from './chat-store';

/** Vietnam is UTC+7 all year; the history shows Vietnam dates whatever the device timezone. */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const vnDay = (at: number): number => Math.floor((at + VN_OFFSET_MS) / DAY_MS);
const pad = (n: number) => String(n).padStart(2, '0');

export type HistoryGroupKey = 'today' | 'yesterday' | 'week' | 'earlier';

export const HISTORY_GROUP_LABEL: Record<HistoryGroupKey, string> = {
  today: 'Hôm nay',
  yesterday: 'Hôm qua',
  week: 'Tuần trước',
  earlier: 'Trước đó',
};

export interface HistoryRow {
  id: string;
  /** The customer's first message. */
  title: string;
  emoji: string;
  /** "17:28 · gợi ý 3 túi" (today) / "10/09 · gợi ý 4 túi" (older). */
  subtitle: string;
  /** Today's rows are full colour, older ones are dimmed (Figma 24:8050). */
  recent: boolean;
}

export interface HistoryGroup {
  key: HistoryGroupKey;
  label: string;
  rows: HistoryRow[];
}

/** The emoji of a conversation, from what the customer asked first. */
export function getConversationEmoji(title: string): string {
  const t = title.toLowerCase();
  if (/cay|ớt/.test(t)) return '🌶';
  if (/chay|healthy|salad|rau/.test(t)) return '🥗';
  if (/ngọt|tráng miệng|bánh|chè/.test(t)) return '🍰';
  if (/rẻ|giá|k\b|\d+k|tiền/.test(t)) return '💰';
  if (/mưa|ấm|bún|phở|mì|nước/.test(t)) return '🍜';
  return '✨';
}

const groupOf = (at: number, now: number): HistoryGroupKey => {
  const days = vnDay(now) - vnDay(at);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days <= 7) return 'week';
  return 'earlier';
};

/**
 * The history list (11.5, Figma 24:8050): conversations newest first, grouped Hôm nay /
 * Hôm qua / Tuần trước / Trước đó (Vietnam days). Pure; conversations without a customer
 * message are left out.
 */
export function buildHistoryGroups(conversations: readonly AiConversation[], now: number = Date.now()): HistoryGroup[] {
  const groups: HistoryGroup[] = [];
  for (const c of [...conversations].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))) {
    const first = c.messages.find((m) => m.role === 'user');
    if (!first) continue;
    const at = Date.parse(c.updatedAt);
    const key = groupOf(at, now);
    const local = new Date(at + VN_OFFSET_MS);
    const when = key === 'today' ? `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}` : `${pad(local.getUTCDate())}/${pad(local.getUTCMonth() + 1)}`;
    const suggested = c.messages.reduce((n, m) => n + (m.role === 'assistant' ? (m.suggestions?.length ?? 0) : 0), 0);
    const row: HistoryRow = {
      id: c.id,
      title: first.text,
      emoji: getConversationEmoji(first.text),
      subtitle: suggested > 0 ? `${when} · gợi ý ${suggested} túi` : when,
      recent: key === 'today',
    };
    const group = groups.find((g) => g.key === key);
    if (group) group.rows.push(row);
    else groups.push({ key, label: HISTORY_GROUP_LABEL[key], rows: [row] });
  }
  return groups;
}

/** The history list, kept current as conversations are saved or deleted. */
export function useConversationHistory() {
  const conversations = useSyncExternalStore(subscribeChat, getConversations, getConversations);
  const groups = buildHistoryGroups(conversations);
  return { groups, count: groups.reduce((n, g) => n + g.rows.length, 0) };
}
