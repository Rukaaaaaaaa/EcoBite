import { View } from 'react-native';

import { AppText, Button, Icon } from '@/components/common';
import { Colors, Radius, Spacing } from '@/constants';

interface ChatErrorNoticeProps {
  message: string;
  /** Label of the action button; omit both to show the message only. */
  actionLabel?: string;
  onAction?: () => void;
}

/** An assistant-side failure shown in the conversation (service down, expired conversation...), with the one action that makes sense. */
export function ChatErrorNotice({ message, actionLabel, onAction }: ChatErrorNoticeProps) {
  return (
    <View
      accessibilityRole="alert"
      style={{ marginLeft: 42, backgroundColor: Colors.white, borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.warning, padding: Spacing.sm, gap: Spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: Spacing.xs, alignItems: 'flex-start' }}>
        <Icon name="warning" size={15} color={Colors.warning} />
        <AppText variant="caption" color="textMuted" style={{ flex: 1, lineHeight: 17 }}>
          {message}
        </AppText>
      </View>
      {actionLabel && onAction ? <Button label={actionLabel} variant="secondary" size="sm" onPress={onAction} style={{ alignSelf: 'flex-start' }} /> : null}
    </View>
  );
}
