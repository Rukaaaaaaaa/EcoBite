import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';

import {
  AiHeroOrb,
  AiPromptCard,
  ChatBubble,
  ChatComposer,
  HEADER_ORB_SIZE,
  HERO_ORB_SIZE,
  SuggestionList,
  TypingBubble,
  useOrbFlight,
  type AiRecommendationItem,
} from '@/components/ai';
import { AppText, Header, IconTile, Screen } from '@/components/common';
import { Colors, Spacing } from '@/constants';
// Resolved here, not inside `components/ai`: components stay presentational (no
// `@/data` imports), and this file (unlike the ones the verify script executes
// under plain Node) is only ever text-scanned, never imported/run outside Metro —
// safe to pull in real bundled photos via the presentation mock.
import { getRecommendationPresentation } from '@/data/ai/recommendation-presentations';
import { useAiChat } from '@/features/ai';
import { useBack } from '@/hooks';
import type { AiSuggestion } from '@/types/ai';

/**
 * 11.1 AI Assistant (Figma 24:7741 -> 24:7820), wired to the MOCK AI service (no real AI).
 * Empty chat: the big orb, "Bạn muốn ăn gì hôm nay?" and four starters. The first message
 * (typed, or a starter, which becomes the customer's own green bubble) starts the
 * transition: the orb shrinks into the header next to "EcoBite AI" and the starters fade
 * out. No scripted greeting. The conversation is kept for the session.
 */
export default function AiAssistantScreen() {
  const router = useRouter();
  const goBack = useBack('/home');
  const { messages, isReplying, send, promptCards } = useAiChat();
  const [text, setText] = useState('');
  const scroller = useRef<ScrollView>(null);
  // destructured: the hook also returns refs, which are only passed to `ref=`, never read while rendering
  const { phase, flight, flightStyle, introOpacity, start: startTransition, rootRef, heroRef, slotRef } = useOrbFlight(messages.length > 0);
  const chatting = phase === 'chat';

  // keep the latest message in view
  useEffect(() => {
    if (chatting) scroller.current?.scrollToEnd({ animated: true });
  }, [messages.length, isReplying, chatting]);

  const submit = (value: string) => {
    if (!value.trim() || isReplying) return;
    void startTransition();
    void send(value);
    setText('');
  };

  const open = ({ target }: AiSuggestion) => {
    if (!target) return;
    if (target.type === 'restaurant') router.push({ pathname: '/restaurant/[id]', params: { id: target.id } });
    else router.push({ pathname: '/food-bag/[id]', params: { id: target.id } });
  };

  /** Resolves each suggestion's `{type, id}` against the AI-only presentation mock (photo, price, rating). At most 2, so one reply never takes over the screen. */
  const buildRecommendations = (suggestions: AiSuggestion[]): AiRecommendationItem[] =>
    suggestions
      .filter((s) => s.target)
      .slice(0, 2)
      .map((s) => {
        const target = s.target!;
        const presentation = getRecommendationPresentation(target.type, target.id);
        return {
          key: s.id,
          label: s.label,
          image: presentation?.image,
          price: presentation?.price,
          rating: presentation?.rating,
          reasons: s.reasons,
          onPress: () => open(s),
        };
      });

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: Colors.paper }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View ref={rootRef} collapsable={false} style={{ flex: 1 }}>
        <Screen
          scroll={false}
          padded={false}
          safeBottom
          header={
            <Header
              titleNode={
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <View>
                    {/* Where the orb lands: just left of the title, which stays centred in both designs. Always laid out, so it can be measured. */}
                    <View
                      ref={slotRef}
                      collapsable={false}
                      style={{ position: 'absolute', right: '100%', top: '50%', marginRight: Spacing.sm, marginTop: -HEADER_ORB_SIZE / 2, width: HEADER_ORB_SIZE, height: HEADER_ORB_SIZE }}>
                      {chatting ? <AiHeroOrb size={HEADER_ORB_SIZE} /> : null}
                    </View>
                    <AppText variant="navTitle" numberOfLines={1} style={{ fontSize: 14.5 }}>
                      EcoBite AI
                    </AppText>
                  </View>
                </View>
              }
              onBack={goBack}
              right={
                <Pressable accessibilityRole="button" accessibilityLabel="Lịch sử trò chuyện" hitSlop={8} onPress={() => router.push('/ai/history')}>
                  <IconTile name="clock" tone="neutral" size="sm" />
                </Pressable>
              }
            />
          }
          footer={<ChatComposer value={text} onChangeText={setText} onSend={() => submit(text)} disabled={isReplying} placeholder="Ví dụ: món cay, rẻ, healthy…" />}>
          {chatting ? (
            <ScrollView
              ref={scroller}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ padding: Spacing.lg, gap: Spacing.s10, flexGrow: 1 }}>
              {messages.map((m) => (
                <View key={m.id} style={{ gap: Spacing.s6, alignItems: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
                  <ChatBubble message={m} />
                  {m.suggestions && m.suggestions.length > 0 ? (
                    <View style={{ width: '100%' }}>
                      <SuggestionList items={buildRecommendations(m.suggestions)} />
                    </View>
                  ) : null}
                </View>
              ))}
              {isReplying ? <TypingBubble /> : null}
            </ScrollView>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: Spacing.lg, paddingTop: 24, paddingBottom: Spacing.lg }}>
              <View style={{ alignItems: 'center' }}>
                {/* hidden while its stand-in flies to the header */}
                <View ref={heroRef} collapsable={false} style={{ opacity: flight ? 0 : 1 }}>
                  <AiHeroOrb size={HERO_ORB_SIZE} />
                </View>
              </View>
              <Animated.View style={{ opacity: introOpacity, gap: 20 }}>
                <View style={{ alignItems: 'center', gap: 2, paddingTop: 16 }}>
                  <AppText variant="cardTitle" style={{ fontSize: 16, lineHeight: 20 }}>
                    Bạn muốn ăn gì hôm nay?
                  </AppText>
                  <AppText variant="muted" color="textMuted">
                    Hãy nhập câu hỏi của bạn nhé.
                  </AppText>
                </View>
                <View style={{ gap: 9 }}>
                  {promptCards.map((card) => (
                    <AiPromptCard key={card.label} label={card.label} emoji={card.emoji} tone={card.tone} onPress={() => submit(card.label)} />
                  ))}
                </View>
              </Animated.View>
            </ScrollView>
          )}
        </Screen>

        {flight && flightStyle ? (
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: flight.left, top: flight.top }, flightStyle]}>
            <AiHeroOrb size={HERO_ORB_SIZE} />
          </Animated.View>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}
