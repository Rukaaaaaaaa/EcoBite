import { Pressable, View } from 'react-native';

import { AppText, Icon } from '@/components/common';
import { AiPromptTint, Colors, Radius, Shadows, Spacing } from '@/constants';

interface AiPromptCardProps {
  label: string;
  emoji: string;
  tone: keyof typeof AiPromptTint;
  onPress: () => void;
}

/** Conversation starter of the empty chat (Figma 24:7741): tinted emoji tile, the question, a chevron. */
export function AiPromptCard({ label, emoji, tone, onPress }: AiPromptCardProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: Spacing.s11,
          height: 56,
          paddingHorizontal: Spacing.s14,
          borderRadius: Radius.lg,
          backgroundColor: Colors.white,
          opacity: pressed ? 0.85 : 1,
        },
        Shadows.card,
      ]}>
      <View style={{ width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: AiPromptTint[tone] }}>
        <AppText style={{ fontSize: 14, lineHeight: 19 }}>{emoji}</AppText>
      </View>
      <AppText variant="bodyStrong" numberOfLines={1} style={{ flex: 1, fontSize: 12.5 }}>
        {label}
      </AppText>
      <Icon name="chevronRight" size={15} color={Colors.textMuted} />
    </Pressable>
  );
}
