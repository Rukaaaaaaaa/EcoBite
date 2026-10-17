import { Pressable } from 'react-native';

import { AppText, Icon } from '@/components/common';
import { Colors } from '@/constants';

interface HomeLinkProps {
  label: string;
  onPress: () => void;
}

/** Right-aligned green link with a chevron (Figma 24:947, "Danh mục món ăn ›" above the categories). */
export function HomeLink({ label, onPress }: HomeLinkProps) {
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={8}
      onPress={onPress}
      style={{ alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: 2 }}>
      <AppText variant="bodyStrong" color="primaryDark" style={{ fontSize: 12, lineHeight: 16 }}>
        {label}
      </AppText>
      <Icon name="chevronRight" size={11} color={Colors.primaryDark} />
    </Pressable>
  );
}
