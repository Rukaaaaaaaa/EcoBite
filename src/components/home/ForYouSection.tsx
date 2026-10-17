import { ScrollView, View, type ImageSourcePropType } from 'react-native';

import { AppText, Icon, Skeleton } from '@/components/common';
import { PopularBagCard } from '@/components/food-bag';
import { BorderWidth, HomeChrome, HomeLayout, Radius } from '@/constants';
import type { FoodArt, Money } from '@/types';

import { HomeSectionHeader } from './HomeSectionHeader';

export interface ForYouCard {
  key: string;
  name: string;
  summary: string;
  restaurantName: string;
  rating: number;
  art: FoodArt;
  image?: ImageSourcePropType;
  price: Money;
  originalPrice: Money;
  /** Short reason chip under the card (e.g. "Hợp sở thích"); none when there is nothing honest to claim. */
  reason: string | null;
  favorite: boolean;
  onToggleFavorite: () => void;
  onPress: () => void;
}

interface ForYouSectionProps {
  loading: boolean;
  pill: string;
  title: string;
  subtitle: string;
  /** Only when the list really is personalized. */
  footer: string | null;
  cards: ForYouCard[];
  onSeeAll: () => void;
}

const GAP = 10;

/**
 * "Dành cho bạn" block of Home (reference "AI cá nhân hóa · Dành riêng cho bạn"): a soft green panel with a pill, the section title,
 * a subtitle, the bag cards (the existing `PopularBagCard`) each with its reason chip, and a footer. Presentational: the caller decides
 * the wording and the data.
 */
export function ForYouSection({ loading, pill, title, subtitle, footer, cards, onSeeAll }: ForYouSectionProps) {
  return (
    <View
      accessibilityLabel={title}
      style={{
        marginHorizontal: HomeLayout.gutter,
        marginTop: HomeLayout.sectionGap,
        paddingTop: 12,
        paddingBottom: 10,
        borderRadius: Radius.card,
        backgroundColor: HomeChrome.impactBg,
        borderWidth: BorderWidth.hairline,
        borderColor: HomeChrome.impactBorder,
        gap: 8,
      }}>
      <View style={{ paddingHorizontal: 12, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4, paddingHorizontal: 10, borderRadius: Radius.pill, backgroundColor: HomeChrome.discountBg }}>
            <Icon name="leaf" size={12} color={HomeChrome.discountText} />
            <AppText variant="label" style={{ fontSize: 9.5, color: HomeChrome.discountText, letterSpacing: 0.5 }}>
              {pill}
            </AppText>
          </View>
        </View>
        <HomeSectionHeader title={title} actionLabel="Xem tất cả" onActionPress={onSeeAll} />
        <AppText variant="caption" color="textMuted" style={{ fontSize: 11 }}>
          {subtitle}
        </AppText>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 4, gap: GAP }}>
        {loading
          ? [0, 1, 2].map((i) => <Skeleton key={i} width={HomeLayout.bagCardWidth} height={190} radius={Radius.card} />)
          : cards.map((card) => (
              <View key={card.key} style={{ width: HomeLayout.bagCardWidth, gap: 6 }}>
                <PopularBagCard
                  name={card.name}
                  summary={card.summary}
                  restaurantName={card.restaurantName}
                  rating={card.rating}
                  art={card.art}
                  image={card.image}
                  price={card.price}
                  originalPrice={card.originalPrice}
                  favorite={card.favorite}
                  onToggleFavorite={card.onToggleFavorite}
                  onPress={card.onPress}
                />
                {card.reason ? (
                  <View style={{ alignSelf: 'flex-start', paddingVertical: 3, paddingHorizontal: 8, borderRadius: Radius.pill, backgroundColor: HomeChrome.discountBg }}>
                    <AppText variant="label" numberOfLines={1} style={{ fontSize: 9.5, color: HomeChrome.discountText }}>
                      {card.reason}
                    </AppText>
                  </View>
                ) : null}
              </View>
            ))}
      </ScrollView>

      {footer && !loading ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12 }}>
          <Icon name="leaf" size={12} color={HomeChrome.heartOff} />
          <AppText variant="caption" color="textMuted" style={{ fontSize: 10.5 }}>
            {footer}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}
