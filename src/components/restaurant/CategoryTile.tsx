import { Pressable, View } from 'react-native';

import { AppText } from '@/components/common';
import { CategoryCircle, CategoryGrid, Colors, FontSize, type CategoryIconKey } from '@/constants';

import { CategoryIcon } from './CategoryIcon';

interface CategoryTileProps {
  label: string;
  /** Vector illustration inside the tile (never a photo). */
  icon: CategoryIconKey;
  /** "7 quán" under the label. */
  countLabel: string;
  selected?: boolean;
  onPress?: () => void;
}

/**
 * Category on "Danh mục món ăn" (Figma 24:1231): 70 px mint rounded square with the
 * illustration, the label and the restaurant count. Selected = the Home filter in use.
 */
export function CategoryTile({ label, icon, countLabel, selected = false, onPress }: CategoryTileProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${label}, ${countLabel}`}
      onPress={onPress}
      style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: 6 }}>
      <View
        style={{
          width: CategoryGrid.tile,
          height: CategoryGrid.tile,
          borderRadius: CategoryGrid.tileRadius,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: selected ? CategoryCircle.selected : Colors.mint,
          borderWidth: 2,
          borderColor: selected ? Colors.primary : 'transparent',
        }}>
        <CategoryIcon name={icon} size={CategoryGrid.tileIcon} selected={selected} />
      </View>
      <View style={{ alignItems: 'center', gap: 1 }}>
        <AppText variant="label" color={selected ? 'primaryDark' : 'text'} numberOfLines={1}>
          {label}
        </AppText>
        <AppText variant="caption" color="textFaint" numberOfLines={1} style={{ fontSize: FontSize.tab, lineHeight: 14 }}>
          {countLabel}
        </AppText>
      </View>
    </Pressable>
  );
}
