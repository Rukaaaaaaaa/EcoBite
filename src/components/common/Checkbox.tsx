import { Pressable, View } from 'react-native';

import { BorderWidth, Colors } from '@/constants';

import { Icon } from './icons';

const RADIUS = { 18: 6, 22: 7, 26: 9 } as const;
const ICON = { 18: 12, 22: 14, 26: 16 } as const;

interface CheckboxProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** 18 px (login / register), 22 px (add-to-cart sheet) or 26 px (cart line, the size of its other buttons). */
  size?: 18 | 22 | 26;
  /** Highlights an unchecked box in red (e.g. terms required). */
  error?: boolean;
  accessibilityLabel?: string;
}

/** Rounded-square checkbox from the reference (radius 6 at 18 px, 7 at 22 px, 9 at 26 px). */
export function Checkbox({ checked, onChange, size = 18, error = false, accessibilityLabel }: CheckboxProps) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={accessibilityLabel}
      hitSlop={8}
      onPress={() => onChange(!checked)}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: RADIUS[size],
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: checked ? Colors.primary : Colors.white,
          borderWidth: checked ? 0 : BorderWidth.ringStrong,
          borderColor: error ? Colors.danger : Colors.border,
        }}>
        {checked ? <Icon name="check" size={ICON[size]} color={Colors.white} strokeWidth={3} /> : null}
      </View>
    </Pressable>
  );
}
