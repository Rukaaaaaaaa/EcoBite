import { View } from 'react-native';

import { Colors, Radius, Shadows, Spacing } from '@/constants';

import { AppText } from './AppText';
import { Icon } from './icons';

interface ToastProps {
  /** Nothing is rendered without a message. */
  message: string | null;
  /** Distance from the bottom of the parent (above a pinned action bar). */
  bottom?: number;
}

/** Short confirmation pill floating over the screen ("Đã thêm vào giỏ hàng"). It does not take touches. */
export function Toast({ message, bottom = Spacing.xl }: ToastProps) {
  if (!message) return null;
  return (
    <View pointerEvents="none" accessibilityLiveRegion="polite" style={{ position: 'absolute', left: 0, right: 0, bottom, alignItems: 'center' }}>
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
      </View>
    </View>
  );
}
