import { Pressable, View } from 'react-native';

import { AppText, Icon } from '@/components/common';
import { AiPromptTint, Colors, Radius, Shadows, Spacing } from '@/constants';

interface HistoryRowCardProps {
  title: string;
  subtitle: string;
  emoji: string;
  /** Today's conversations: violet tile, full colour. Older ones: neutral tile, dimmed. */
  recent: boolean;
  /** Delete mode: a red checkbox replaces the chevron. */
  selecting?: boolean;
  selected?: boolean;
  onPress: () => void;
}

/** One conversation of the AI history (Figma 24:8050 / 74:617). */
export function HistoryRowCard({ title, subtitle, emoji, recent, selecting = false, selected = false, onPress }: HistoryRowCardProps) {
  return (
    <Pressable
      accessibilityRole={selecting ? 'checkbox' : 'button'}
      accessibilityState={selecting ? { checked: selected } : undefined}
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: Spacing.md,
          height: 66,
          paddingHorizontal: Spacing.s14,
          borderRadius: Radius.lg,
          backgroundColor: Colors.white,
          opacity: (recent ? 1 : 0.78) * (pressed ? 0.85 : 1),
        },
        Shadows.card,
      ]}>
      <View style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: recent ? AiPromptTint.violet : Colors.neutralSoft }}>
        <AppText style={{ fontSize: 15, lineHeight: 20 }}>{emoji}</AppText>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <AppText variant="bodyStrong" numberOfLines={1} style={{ fontSize: 12.5 }}>
          {title}
        </AppText>
        <AppText variant="caption" color="textFaint" numberOfLines={1} style={{ fontSize: 11 }}>
          {subtitle}
        </AppText>
      </View>
      {selecting ? (
        <View
          style={{
            width: 18,
            height: 18,
            borderRadius: 5,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 2,
            borderColor: Colors.danger,
            backgroundColor: selected ? Colors.danger : Colors.white,
          }}>
          {selected ? <Icon name="check" size={12} color={Colors.white} strokeWidth={3} /> : null}
        </View>
      ) : (
        <Icon name="chevronRight" size={15} color={Colors.textMuted} />
      )}
    </Pressable>
  );
}
