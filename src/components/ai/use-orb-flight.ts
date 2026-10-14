import { useCallback, useRef, useState } from 'react';
import { Animated, Easing, type View } from 'react-native';

/** Sizes of the orb before (empty chat) and after (next to "EcoBite AI") the transition. */
export const HERO_ORB_SIZE = 104;
export const HEADER_ORB_SIZE = 32;
const DURATION_MS = 520;

export type ChatIntroPhase = 'intro' | 'leaving' | 'chat';

export interface OrbFlight {
  /** Where the flying orb starts, relative to the screen root. */
  left: number;
  top: number;
  /** How far its centre travels to reach the header slot. */
  dx: number;
  dy: number;
}

type Measurable = View | null;

const measure = (node: Measurable): Promise<{ x: number; y: number; width: number; height: number } | null> =>
  new Promise((resolve) => {
    if (!node) return resolve(null);
    node.measureInWindow((x, y, width, height) => resolve(width > 0 && height > 0 ? { x, y, width, height } : null));
  });

/**
 * The chat's opening transition (Figma 24:7741 -> 24:7820), purely visual: when the
 * conversation starts, the big orb shrinks and flies into the header next to
 * "EcoBite AI" while the title and the starters fade out. `progress` runs 0 -> 1.
 * If a position cannot be measured the screen simply switches without the flight.
 */
export function useOrbFlight(hasMessages: boolean) {
  // 'leaving' while the orb flies; otherwise the layout simply follows the conversation, so
  // "+ Hội thoại mới" (empty) and a conversation opened from the history both show right away
  const [flying, setFlying] = useState(false);
  const [starting, setStarting] = useState(false);
  const [flight, setFlight] = useState<OrbFlight | null>(null);
  // state, not a ref read during render: the same Animated.Value for the screen's lifetime
  const [progress] = useState(() => new Animated.Value(0));
  const rootRef = useRef<View>(null);
  const heroRef = useRef<View>(null);
  const slotRef = useRef<View>(null);
  const phase: ChatIntroPhase = flying ? 'leaving' : hasMessages && !starting ? 'chat' : 'intro';

  const start = useCallback(async () => {
    if (phase !== 'intro') return;
    setStarting(true); // keeps the intro up while the first message lands and the positions are measured
    const [root, hero, slot] = await Promise.all([measure(rootRef.current), measure(heroRef.current), measure(slotRef.current)]);
    if (root && hero && slot) {
      setFlight({
        left: hero.x - root.x,
        top: hero.y - root.y,
        dx: slot.x + slot.width / 2 - (hero.x + hero.width / 2),
        dy: slot.y + slot.height / 2 - (hero.y + hero.height / 2),
      });
    }
    progress.setValue(0);
    setFlying(true);
    Animated.timing(progress, { toValue: 1, duration: DURATION_MS, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }).start(() => {
      setFlying(false);
      setStarting(false);
      setFlight(null);
    });
  }, [phase, progress]);

  /** Transform of the flying orb: centre to the header slot, 104 px down to 32 px. */
  const flightStyle = flight
    ? {
        transform: [
          { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, flight.dx] }) },
          { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, flight.dy] }) },
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1, HEADER_ORB_SIZE / HERO_ORB_SIZE] }) },
        ],
      }
    : null;

  /** The title and the starters fade out during the first half of the flight; fully shown otherwise. */
  const introOpacity = phase === 'leaving' ? progress.interpolate({ inputRange: [0, 0.5], outputRange: [1, 0], extrapolate: 'clamp' }) : 1;

  return { phase, flight, flightStyle, introOpacity, start, rootRef, heroRef, slotRef };
}
