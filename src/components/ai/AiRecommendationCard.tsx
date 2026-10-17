import { Image, View, type ImageSourcePropType } from 'react-native';

import { AppText, Button, Icon } from '@/components/common';
import { Colors, Radius, Shadows, Spacing } from '@/constants';

const IMAGE_SIZE = 64;

interface AiRecommendationCardProps {
  label: string;
  image?: ImageSourcePropType;
  /** Restaurant name (real assistant). */
  subtitle?: string;
  /** Pre-formatted display string, e.g. "45.000đ". */
  price?: string;
  /** Pre-formatted original price, shown struck through next to `price`. */
  originalPrice?: string;
  /** Pre-formatted discount, e.g. "-50%". */
  discountLabel?: string;
  /** Pre-formatted display string, e.g. "4.7". */
  rating?: string;
  /** One line of live facts, e.g. "Còn 3 túi · nhận 17:30 – 19:30". */
  meta?: string;
  /** Short "why this fits" lines. */
  reasons?: string[];
  /** How many reasons to show (3 for the mock; the real assistant shows every safety line it has). */
  maxReasons?: number;
  /** An honest limit the user must see (e.g. "some information is not verified"). */
  caution?: string;
  onPress: () => void;
}

/**
 * One compact, unified AI recommendation panel: photo + name/price/rating at the
 * top, a small pale-blue "why I suggest this" block with check-marked reasons, then
 * the CTA — all inside a single white card, not two separate large blocks. The mock
 * shows only name/price/rating; the real assistant adds the restaurant, the struck-through
 * original price, live stock and any safety caution, all read from the catalog.
 */
export function AiRecommendationCard({
  label,
  image,
  subtitle,
  price,
  originalPrice,
  discountLabel,
  rating,
  meta,
  reasons = [],
  maxReasons = 3,
  caution,
  onPress,
}: AiRecommendationCardProps) {
  return (
    <View style={[{ backgroundColor: Colors.white, borderRadius: Radius.lg, padding: Spacing.sm, gap: Spacing.sm }, Shadows.card]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
        {image ? (
          <Image source={image} resizeMode="cover" style={{ width: IMAGE_SIZE, height: IMAGE_SIZE, borderRadius: Radius.image }} />
        ) : (
          <View style={{ width: IMAGE_SIZE, height: IMAGE_SIZE, borderRadius: Radius.image, backgroundColor: Colors.mint }} />
        )}
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.xs }}>
            <AppText variant="rowTitle" numberOfLines={1} style={{ flex: 1, fontSize: 15 }}>
              {label}
            </AppText>
            {rating ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                <Icon name="star" size={11} color={Colors.warning} />
                <AppText variant="label" color="textMuted" style={{ fontSize: 11 }}>
                  {rating}
                </AppText>
              </View>
            ) : null}
          </View>
          {subtitle ? (
            <AppText variant="caption" color="textMuted" numberOfLines={1}>
              {subtitle}
            </AppText>
          ) : null}
          {price ? (
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: Spacing.xs }}>
              <AppText variant="price" style={{ fontSize: 15 }}>
                {price}
              </AppText>
              {originalPrice ? (
                <AppText variant="caption" color="textFaint" style={{ textDecorationLine: 'line-through' }}>
                  {originalPrice}
                </AppText>
              ) : null}
              {discountLabel ? (
                <AppText variant="label" color="primaryText" style={{ fontSize: 11 }}>
                  {discountLabel}
                </AppText>
              ) : null}
            </View>
          ) : null}
          {meta ? (
            <AppText variant="caption" color="textMuted" numberOfLines={2}>
              {meta}
            </AppText>
          ) : null}
        </View>
      </View>

      {reasons.length > 0 ? (
        <View style={{ backgroundColor: Colors.tileBlue, borderRadius: Radius.sm, padding: Spacing.sm, gap: 6 }}>
          <AppText variant="label" style={{ fontSize: 13 }}>
            Vì sao mình gợi ý món này?
          </AppText>
          <View style={{ gap: 5 }}>
            {reasons.slice(0, maxReasons).map((reason) => (
              <View key={reason} style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
                <View style={{ width: 13, height: 13, marginTop: 1, borderRadius: 7, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="check" size={7} color={Colors.white} strokeWidth={3.2} />
                </View>
                <AppText variant="caption" color="textMuted" style={{ flex: 1, lineHeight: 15 }}>
                  {reason}
                </AppText>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {caution ? (
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
          <Icon name="warning" size={13} color={Colors.warning} />
          <AppText variant="caption" color="textMuted" style={{ flex: 1, lineHeight: 15 }}>
            {caution}
          </AppText>
        </View>
      ) : null}

      <Button label="Xem chi tiết món →" variant="primary" size="sm" onPress={onPress} style={{ width: '100%' }} />
    </View>
  );
}
