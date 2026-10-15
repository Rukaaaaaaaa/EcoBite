import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';

import {
  AiHeroOrb,
  AiPromptCard,
  ChatBubble,
  ChatComposer,
  ChatErrorNotice,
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
import { getFoodBagImage } from '@/media/images';
import type { AiRecommendation, AiSuggestion } from '@/types/ai';
import { formatMoney } from '@/utils/format';

/**
 * 11.1 AI Assistant (Figma 24:7741 -> 24:7820). Connected to the backend it talks to the REAL assistant (recommendation
 * cards come from live catalog data); without a backend it shows the canned mock and says so.
 * Empty chat: the big orb, "Bạn muốn ăn gì hôm nay?" and four starters. The first message
 * (typed, or a starter, which becomes the customer's own green bubble) starts the
 * transition: the orb shrinks into the header next to "EcoBite AI" and the starters fade
 * out. No scripted greeting. The conversation is kept for the session.
 */
export default function AiAssistantScreen() {
  const router = useRouter();
  const goBack = useBack('/home');
  const { messages, isReplying, failure, send, retry, startNewConversation, isReal, promptCards } = useAiChat();
  const [text, setText] = useState('');
  const scroller = useRef<ScrollView>(null);
  // destructured: the hook also returns refs, which are only passed to `ref=`, never read while rendering
  const { phase, flight, flightStyle, introOpacity, start: startTransition, rootRef, heroRef, slotRef } = useOrbFlight(messages.length > 0);
  const chatting = phase === 'chat';

  // keep the latest message in view
  useEffect(() => {
    if (chatting) scroller.current?.scrollToEnd({ animated: true });
  }, [messages.length, isReplying, chatting, failure]);

  const submit = (value: string) => {
    if (!value.trim() || isReplying) return;
    void startTransition();
    void send(value);
    setText('');
  };

  const openBag = (id: string) => router.push({ pathname: '/food-bag/[id]', params: { id } });

  const open = ({ target }: AiSuggestion) => {
    if (!target) return;
    if (target.type === 'restaurant') router.push({ pathname: '/restaurant/[id]', params: { id: target.id } });
    else openBag(target.id);
  };

  /** Mock: resolves each suggestion's `{type, id}` against the AI-only presentation mock (photo, price, rating). At most 2, so one reply never takes over the screen. */
  const buildMockRecommendations = (suggestions: AiSuggestion[]): AiRecommendationItem[] =>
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

  /** Real assistant: every value is the catalog's (name, restaurant, price, stock); the bag id opens the existing detail screen. */
  const buildRecommendations = (items: AiRecommendation[]): AiRecommendationItem[] =>
    items.map((r) => ({
      key: r.bagId,
      label: r.name,
      subtitle: r.restaurantName || undefined,
      image: getFoodBagImage(r.bagId),
      price: formatMoney(r.price),
      originalPrice: r.originalPrice > r.price ? formatMoney(r.originalPrice) : undefined,
      discountLabel: r.discountPercent > 0 ? `-${r.discountPercent}%` : undefined,
      meta: `Còn ${r.left} túi${r.pickupLabel ? ` · nhận ${r.pickupLabel}` : ''}`,
      reasons: r.reasons,
      maxReasons: 4,
      caution: r.safety.unverified.length > 0 ? 'Một số thông tin chưa được quán xác minh, bạn nên kiểm tra kỹ trước khi đặt.' : undefined,
      onPress: () => openBag(r.bagId),
    }));

  const failureAction =
    failure?.kind === 'expired'
      ? { label: 'Bắt đầu cuộc trò chuyện mới', onPress: startNewConversation }
      : failure && failure.kind !== 'unauthorized'
        ? { label: 'Thử lại', onPress: () => void retry() }
        : null;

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
              <AppText variant="caption" color="textFaint" style={{ textAlign: 'center' }}>
                {isReal
                  ? 'Gợi ý lấy từ dữ liệu EcoBite. Thông tin dị ứng chỉ dựa trên dữ liệu quán cung cấp, bạn nên kiểm tra lại trước khi đặt.'
                  : 'Bản thử nghiệm: câu trả lời được mô phỏng.'}
              </AppText>
              {messages.map((m) => (
                <View key={m.id} style={{ gap: Spacing.s6, alignItems: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
                  <ChatBubble message={m} />
                  {m.recommendations && m.recommendations.length > 0 ? (
                    <View style={{ width: '100%' }}>
                      <SuggestionList items={buildRecommendations(m.recommendations)} />
                    </View>
                  ) : m.suggestions && m.suggestions.length > 0 ? (
                    <View style={{ width: '100%' }}>
                      <SuggestionList items={buildMockRecommendations(m.suggestions)} />
                    </View>
                  ) : null}
                  {m.warningText ? <ChatBubble message={{ role: 'assistant', text: m.warningText }} /> : null}
                  {m.notices?.includes('PICKUP_ONLY') ? (
                    <ChatBubble message={{ role: 'assistant', text: 'Lưu ý: EcoBite hiện chỉ hỗ trợ tự đến quán nhận túi, chưa có giao hàng.' }} />
                  ) : null}
                </View>
              ))}
              {isReplying ? <TypingBubble /> : null}
              {failure && !isReplying ? <ChatErrorNotice message={failure.message} actionLabel={failureAction?.label} onAction={failureAction?.onPress} /> : null}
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
