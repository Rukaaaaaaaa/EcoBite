import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { Icon } from '@/components/common';
import { BorderWidth, Colors, FontSize, Shadows, Spacing } from '@/constants';

interface ChatComposerProps {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  /** A reply is being produced: sending is blocked. */
  disabled?: boolean;
  placeholder?: string;
}

/**
 * Message input (Figma 24:7741): one white rounded field with the green square send
 * button inside it on the right; a green ring while typing. Send is disabled while
 * the field is empty or a reply is on its way.
 */
export function ChatComposer({ value, onChangeText, onSend, disabled = false, placeholder = 'Nhập tin nhắn' }: ChatComposerProps) {
  const [focused, setFocused] = useState(false);
  const canSend = value.trim().length > 0 && !disabled;
  return (
    <View style={{ paddingHorizontal: Spacing.lg, paddingTop: Spacing.s10, paddingBottom: Spacing.s10, backgroundColor: Colors.paper }}>
      <View
        style={[
          {
            flexDirection: 'row',
            alignItems: 'center',
            height: 50,
            paddingLeft: Spacing.s14,
            paddingRight: 8,
            borderRadius: 16,
            backgroundColor: Colors.white,
            borderWidth: focused ? BorderWidth.ringStrong : BorderWidth.hairline,
            borderColor: focused ? Colors.primary : Colors.border,
          },
          Shadows.card,
        ]}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          onSubmitEditing={canSend ? onSend : undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          returnKeyType="send"
          blurOnSubmit={false}
          placeholder={placeholder}
          placeholderTextColor={Colors.textFaint}
          accessibilityLabel="Tin nhắn"
          selectionColor={Colors.primary}
          style={{ flex: 1, height: '100%', color: Colors.text, fontSize: FontSize.row }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Gửi"
          disabled={!canSend}
          onPress={onSend}
          style={{ width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: canSend ? Colors.primary : Colors.disabledFill }}>
          <Icon name="chevronRight" size={17} color={canSend ? Colors.white : Colors.disabledText} strokeWidth={2.6} />
        </Pressable>
      </View>
    </View>
  );
}
