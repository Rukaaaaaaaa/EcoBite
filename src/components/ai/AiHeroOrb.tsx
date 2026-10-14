import { LinearGradient } from 'expo-linear-gradient';
import { View } from 'react-native';

import { Icon } from '@/components/common';
import { Colors, Shadows } from '@/constants';

interface AiHeroOrbProps {
  /** 104 px on the empty chat, 32 px next to "EcoBite AI" once the conversation has started. */
  size: number;
}

/**
 * The EcoBite AI orb of the chat screen (Figma 24:7741 / 24:7820), in the same EcoBite
 * green as the floating orb that opens the chat (`AiOrb`): green sphere, a soft white
 * highlight and the white leaf, so the assistant looks the same everywhere. Purely visual.
 */
export function AiHeroOrb({ size }: AiHeroOrbProps) {
  return (
    <LinearGradient
      colors={[Colors.primaryLight, Colors.primary, Colors.primaryDark]}
      start={{ x: 0.15, y: 0.1 }}
      end={{ x: 0.85, y: 0.95 }}
      style={[{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' }, size > 48 ? Shadows.card : null]}>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: size * 0.19,
          top: size * 0.13,
          width: size * 0.33,
          height: size * 0.2,
          borderRadius: size,
          backgroundColor: Colors.white,
          opacity: 0.4,
        }}
      />
      <Icon name="leaf" size={Math.round(size * 0.35)} color={Colors.white} />
    </LinearGradient>
  );
}
