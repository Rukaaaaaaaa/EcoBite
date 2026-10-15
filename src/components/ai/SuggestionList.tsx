import { View, type ImageSourcePropType } from 'react-native';

import { Spacing } from '@/constants';

import { AiRecommendationCard } from './AiRecommendationCard';

export interface AiRecommendationItem {
  key: string;
  label: string;
  image?: ImageSourcePropType;
  subtitle?: string;
  price?: string;
  originalPrice?: string;
  discountLabel?: string;
  rating?: string;
  meta?: string;
  reasons?: string[];
  maxReasons?: number;
  caution?: string;
  onPress: () => void;
}

interface SuggestionListProps {
  /** Already-resolved recommendation data. Presentation lookup stays in the screen —
   * `components/ai` never imports `@/data`, so it stays purely presentational. */
  items: AiRecommendationItem[];
}

/**
 * Recommendations inside an assistant turn: compact `AiRecommendationCard`s,
 * stacked vertically so they keep scrolling with the rest of the conversation.
 */
export function SuggestionList({ items }: SuggestionListProps) {
  if (items.length === 0) return null;

  return (
    <View style={{ gap: Spacing.sm }}>
      {items.map(({ key, ...card }) => (
        <AiRecommendationCard key={key} {...card} />
      ))}
    </View>
  );
}
