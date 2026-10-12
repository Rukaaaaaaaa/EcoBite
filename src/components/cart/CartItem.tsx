import { Pressable, View, type ImageSourcePropType } from 'react-native';

import { AppText, Card, Icon, QuantityStepper } from '@/components/common';
import { FoodBagImage, FoodBagPrice } from '@/components/food-bag';
import { Colors, FontFamily, Spacing, StepperStyles } from '@/constants';
import type { CartItem as CartItemModel, FoodArt, Money } from '@/types';

interface CartItemProps {
  item: CartItemModel;
  art: FoodArt;
  image?: ImageSourcePropType;
  /** Second line, e.g. the bag summary "Cơm + 2 món mặn + canh". */
  summary?: string;
  /** Price of one bag after the own-box discount; defaults to the bag price. */
  unitPayable?: Money;
  /** "−2.000đ/túi", shown next to "mang hộp riêng". */
  ownBoxHint?: string;
  /** Bags the restaurant has left (stepper upper bound). */
  maxQuantity?: number;
  /** Called with the requested quantity (1 … max). The stepper never removes the line. */
  onChangeQuantity: (next: number) => void;
  /** The red × button (Figma 24:3584): the only way to remove the line. Hidden without a handler. */
  onRemove?: () => void;
}

/** Cart line (reference 6.1): image, name, summary, price, the small stepper and the red remove button. */
export function CartItem({ item, art, image, summary, unitPayable, ownBoxHint, maxQuantity, onChangeQuantity, onRemove }: CartItemProps) {
  const tile = StepperStyles.sizes.sm;
  return (
    <Card style={{ flexDirection: 'row', gap: Spacing.md, padding: Spacing.md }}>
      <FoodBagImage art={art} image={image} size={70} radius={14} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm }}>
          <AppText variant="rowTitle" numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
            {item.name}
          </AppText>
          {onRemove ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Xoá ${item.name} khỏi giỏ`}
              hitSlop={8}
              onPress={onRemove}
              style={({ pressed }) => ({
                width: tile.tile,
                height: tile.tile,
                borderRadius: tile.radius,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: Colors.danger,
                opacity: pressed ? 0.8 : 1,
              })}>
              <Icon name="close" size={tile.icon} color={Colors.white} strokeWidth={2.6} />
            </Pressable>
          ) : null}
        </View>
        {summary ? (
          <AppText variant="caption" color="textMuted" numberOfLines={1}>
            {summary}
          </AppText>
        ) : null}
        {item.ownBox ? (
          <AppText variant="caption" color="primaryDark" style={{ fontFamily: FontFamily.bold }}>
            mang hộp riêng{ownBoxHint ? ` (${ownBoxHint})` : ''}
          </AppText>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 3 }}>
          <FoodBagPrice price={unitPayable ?? item.unitPrice} originalPrice={item.originalPrice} />
          <QuantityStepper value={item.quantity} min={1} max={maxQuantity} onChange={onChangeQuantity} />
        </View>
      </View>
    </Card>
  );
}
