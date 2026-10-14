import { useEffect, useRef, useState } from 'react';
import { Animated, View } from 'react-native';

import { AppText } from '@/components/common';
import { BubbleLift, Colors, FontSize } from '@/constants';
import type { AiMessage } from '@/types/ai';

interface ChatBubbleProps {
  message: Pick<AiMessage, 'role' | 'text'>;
}

/** Bubble tail: the corner nearest the speaker is squared off (6 px), the others stay round (17 px). */
const TAIL = 6;
const ROUND = 17;

/**
 * Chat bubble (Figma 24:7820): max 78% width, no avatar. Customer = solid EcoBite green
 * with white text on the right, tail bottom-right. Assistant = white on the left with
 * the soft card lift, tail bottom-left. New bubbles fade and rise in.
 */
export function ChatBubble({ message }: ChatBubbleProps) {
  const mine = message.role === 'user';
  const [enter] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(enter, { toValue: 1, duration: 260, useNativeDriver: true }).start();
  }, [enter]);
  return (
    <Animated.View
      style={{
        alignSelf: mine ? 'flex-end' : 'flex-start',
        maxWidth: '78%',
        opacity: enter,
        transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
      }}>
      <View
        style={[
          {
            paddingVertical: 11,
            paddingHorizontal: 14,
            borderRadius: ROUND,
            backgroundColor: mine ? Colors.primary : Colors.white,
          },
          mine ? { borderBottomRightRadius: TAIL } : [{ borderBottomLeftRadius: TAIL }, BubbleLift],
        ]}>
        <AppText color={mine ? 'white' : 'text'} style={{ fontSize: FontSize.small, lineHeight: 18.75 }}>
          {message.text}
        </AppText>
      </View>
    </Animated.View>
  );
}

/** One dot of `TypingBubble`, pulsing on its own delayed loop. */
function TypingDot({ delay }: { delay: number }) {
  const opacity = useRef(new Animated.Value(0.35)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(opacity, { toValue: 1, duration: 340, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.35, duration: 340, useNativeDriver: true }),
        Animated.delay(600 - delay),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [delay, opacity]);
  return <Animated.View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: Colors.primaryDark, opacity }} />;
}

/** Subtle "Đang trả lời…" placeholder while the mock reply is on its way. */
export function TypingBubble() {
  return (
    <View style={{ alignSelf: 'flex-start' }}>
      <View
        accessibilityLabel="Trợ lý đang trả lời"
        style={[{ flexDirection: 'row', gap: 4, paddingVertical: 12, paddingHorizontal: 14, borderRadius: ROUND, borderBottomLeftRadius: TAIL, backgroundColor: Colors.white }, BubbleLift]}>
        <TypingDot delay={0} />
        <TypingDot delay={150} />
        <TypingDot delay={300} />
      </View>
    </View>
  );
}
