import { Animated, Pressable } from 'react-native';

import { AppText, Icon, type IconName } from '@/components/common';
import { Colors, Shadows } from '@/constants';

/** Full width of the labelled button, and its size once collapsed to a square icon button. */
export const ACTION_WIDE = 148;
export const ACTION_SQUARE = 36;

interface CollapsingActionButtonProps {
  label: string;
  icon: IconName;
  tone: 'primary' | 'danger';
  /** 0 = labelled pill, 1 = 36 px icon square. It shrinks towards its right edge. */
  collapse: Animated.Value;
  /** Highlighted while its mode is on (delete mode for the trash button). */
  active?: boolean;
  onPress: () => void;
}

/**
 * Header action of the AI history (Figma 24:8050 -> 74:186): a labelled pill ("+ Hội thoại
 * mới", "Xóa hội thoại") that shrinks into a square icon button once the list scrolls.
 */
export function CollapsingActionButton({ label, icon, tone, collapse, active = false, onPress }: CollapsingActionButtonProps) {
  const width = collapse.interpolate({ inputRange: [0, 1], outputRange: [ACTION_WIDE, ACTION_SQUARE] });
  const labelOpacity = collapse.interpolate({ inputRange: [0, 0.5], outputRange: [1, 0], extrapolate: 'clamp' });
  const labelWidth = collapse.interpolate({ inputRange: [0, 1], outputRange: [ACTION_WIDE - 40, 0] });
  return (
    // the shadow sits on a box with the button's own rounded corners, so no square corners show behind it
    <Animated.View style={[{ width, height: ACTION_SQUARE, alignSelf: 'flex-end', borderRadius: 12 }, Shadows.card]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: active }}
        onPress={onPress}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 5,
          borderRadius: 12,
          overflow: 'hidden',
          backgroundColor: tone === 'primary' ? Colors.primary : Colors.danger,
          opacity: pressed ? 0.85 : 1,
          borderWidth: active ? 2 : 0,
          borderColor: Colors.white,
        })}>
        <Icon name={icon} size={16} color={Colors.white} strokeWidth={2.4} />
        <Animated.View style={{ maxWidth: labelWidth, opacity: labelOpacity, overflow: 'hidden' }}>
          <AppText variant="button" color="white" numberOfLines={1}>
            {label}
          </AppText>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}
