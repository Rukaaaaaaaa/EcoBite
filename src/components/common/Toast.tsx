import { Pressable, View } from 'react-native';

import { BorderWidth, Colors, Radius, Shadows, Spacing } from '@/constants';

import { AppText } from './AppText';
import { Icon } from './icons';

interface ToastProps {
  /** Nothing is rendered without a message. */
  message: string | null;
  /** Distance from the bottom of the parent (above a pinned action bar). */
  bottom?: number;
  /** Optional shortcut inside the pill ("Xem giỏ hàng"). Ignoring it is fine: the pill goes away by itself. */
  action?: { label: string; onPress: () => void };
}

/**
 * Short confirmation pill floating over the screen ("Đã thêm vào giỏ hàng"). Only its
 * action takes touches; everything around and under the pill stays usable.
 */
export function Toast({ message, bottom = Spacing.xl, action }: ToastProps) {
  if (!message) return null;
  return (
    <View pointerEvents="box-none" accessibilityLiveRegion="polite" style={{ position: 'absolute', left: 0, right: 0, bottom, alignItems: 'center' }}>
      <View
        accessibilityRole="alert"
        style={[
          {
            flexDirection: 'row',
            alignItems: 'center',
            gap: Spacing.sm,
            paddingVertical: Spacing.s10,
            paddingHorizontal: Spacing.lg,
            borderRadius: Radius.pill,
            backgroundColor: Colors.text,
          },
          Shadows.card,
        ]}>
        <Icon name="check" size={15} color={Colors.white} strokeWidth={2.8} />
        <AppText variant="bodyStrong" color="white">
          {message}
        </AppText>
        {action ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={10}
            onPress={action.onPress}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 2,
              marginLeft: Spacing.xs,
              paddingLeft: Spacing.md,
              borderLeftWidth: BorderWidth.hairline,
              borderLeftColor: Colors.textFaint,
              opacity: pressed ? 0.7 : 1,
            })}>
            <AppText variant="label" style={{ color: Colors.mint }}>
              {action.label}
            </AppText>
            <Icon name="chevronRight" size={11} color={Colors.mint} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
