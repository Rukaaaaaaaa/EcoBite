import { useState } from 'react';
import { Animated, Pressable, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ACTION_SQUARE, CollapsingActionButton, HistoryRowCard } from '@/components/ai';
import { AppText, ConfirmDialog, EmptyState, Header, Icon, Screen } from '@/components/common';
import { Colors, Radius, Shadows, Spacing } from '@/constants';
import { deleteConversations, openConversation, startNewConversation, useConversationHistory } from '@/features/ai';
import { useBack } from '@/hooks';

/** Scrolled this far, the two header actions collapse into icon buttons. */
const COLLAPSE_AT = 12;

/**
 * 11.5 AI history (Figma 24:8050, 74:186, 74:617): the account's conversations (D-37) grouped by
 * day. A row opens it in the chat; "+ Hội thoại mới" starts an empty chat (the current one
 * stays in the list). Scrolling collapses both actions into icon buttons. The trash starts
 * delete mode: checkboxes on the rows, and two buttons fade in at the bottom (select all,
 * confirm); confirming asks once more before deleting.
 */
export default function AiHistoryScreen() {
  const goBack = useBack('/ai');
  const insets = useSafeAreaInsets();
  const { groups, count } = useConversationHistory();
  const [collapse] = useState(() => new Animated.Value(0));
  const [deleteBar] = useState(() => new Animated.Value(0));
  const [collapsed, setCollapsed] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const allIds = groups.flatMap((g) => g.rows.map((r) => r.id));
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = e.nativeEvent.contentOffset.y > COLLAPSE_AT;
    if (next === collapsed) return;
    setCollapsed(next);
    Animated.timing(collapse, { toValue: next ? 1 : 0, duration: 220, useNativeDriver: false }).start();
  };

  const setSelectMode = (on: boolean) => {
    setSelecting(on);
    setSelected(new Set());
    Animated.timing(deleteBar, { toValue: on ? 1 : 0, duration: 240, useNativeDriver: true }).start();
  };

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const open = (id: string) => {
    if (openConversation(id)) goBack();
  };

  const newConversation = () => {
    startNewConversation();
    goBack();
  };

  const remove = () => {
    deleteConversations([...selected]);
    setConfirming(false);
    setSelectMode(false);
  };

  return (
    <View style={{ flex: 1, backgroundColor: Colors.paper }}>
      <Screen scroll={false} padded={false} safeBottom header={<Header title="Hỏi EcoBite AI" onBack={goBack} />}>
        {/* the line under the header appears once the list slides beneath it (74:186) */}
        <Animated.View pointerEvents="none" style={[{ height: 1, backgroundColor: Colors.divider, opacity: collapse }, Shadows.card]} />
        {count === 0 ? (
          <View style={{ flex: 1, paddingHorizontal: Spacing.lg }}>
            <EmptyState
              icon="clock"
              title="Chưa có hội thoại nào"
              message="Hỏi EcoBite AI một câu, hội thoại sẽ được lưu ở đây cho tài khoản của bạn."
              primaryAction={{ label: 'Bắt đầu hỏi EcoBite AI', onPress: newConversation }}
            />
          </View>
        ) : (
          <Animated.ScrollView
            onScroll={onScroll}
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: Spacing.lg, paddingTop: 52, paddingBottom: 96, gap: Spacing.md }}>
            {groups.map((group) => (
              <View key={group.key} style={{ gap: Spacing.md }}>
                <AppText variant="label" color="textMuted" style={{ textTransform: 'uppercase', letterSpacing: 0.69 }}>
                  {group.label}
                </AppText>
                {group.rows.map((row) => (
                  <HistoryRowCard
                    key={row.id}
                    title={row.title}
                    subtitle={row.subtitle}
                    emoji={row.emoji}
                    recent={row.recent}
                    selecting={selecting}
                    selected={selected.has(row.id)}
                    onPress={() => (selecting ? toggle(row.id) : open(row.id))}
                  />
                ))}
              </View>
            ))}
            <View style={{ flexDirection: 'row', gap: Spacing.s11, padding: Spacing.s14, borderRadius: Radius.lg, backgroundColor: Colors.mint, marginTop: Spacing.sm }}>
              <Icon name="lock" size={18} color={Colors.primaryText} />
              <AppText variant="caption" color="primaryText" style={{ flex: 1, lineHeight: 17 }}>
                Bản MVP <AppText variant="label" color="primaryText">chưa nối AI thật</AppText> — câu trả lời là mô phỏng. Hội thoại được lưu cho tài khoản của bạn tới khi bạn xoá.
              </AppText>
            </View>
          </Animated.ScrollView>
        )}
      </Screen>

      {/* "+ Hội thoại mới" sits in the header row, "Xóa hội thoại" just below; both collapse to the right */}
      <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + Spacing.s6, right: Spacing.lg, gap: Spacing.sm, alignItems: 'flex-end' }}>
        <CollapsingActionButton label="Hội thoại mới" icon="plus" tone="primary" collapse={collapse} onPress={newConversation} />
        {count > 0 ? (
          <CollapsingActionButton label="Xóa hội thoại" icon="trash" tone="danger" collapse={collapse} active={selecting} onPress={() => setSelectMode(!selecting)} />
        ) : null}
      </View>

      {/* delete mode: select all + confirm fade in at the bottom right (74:617) */}
      <Animated.View
        pointerEvents={selecting ? 'box-none' : 'none'}
        style={{ position: 'absolute', right: Spacing.lg, bottom: insets.bottom + Spacing.xl, flexDirection: 'row', gap: Spacing.s10, opacity: deleteBar }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={allSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
          onPress={() => setSelected(allSelected ? new Set() : new Set(allIds))}
          style={[{ width: ACTION_SQUARE, height: ACTION_SQUARE, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.danger }, Shadows.card]}>
          <View style={{ width: 12, height: 12, borderRadius: 4, borderWidth: 2, borderColor: Colors.white, backgroundColor: allSelected ? Colors.white : Colors.danger }} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Xoá các hội thoại đã chọn"
          disabled={selected.size === 0}
          onPress={() => setConfirming(true)}
          style={[
            { width: ACTION_SQUARE, height: ACTION_SQUARE, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.danger, opacity: selected.size === 0 ? 0.45 : 1 },
            Shadows.card,
          ]}>
          <Icon name="check" size={16} color={Colors.white} strokeWidth={3} />
        </Pressable>
      </Animated.View>

      <ConfirmDialog
        visible={confirming}
        tone="danger"
        title={selected.size === allIds.length ? 'Xoá tất cả hội thoại?' : `Xoá ${selected.size} hội thoại?`}
        message="Hội thoại đã xoá không khôi phục được."
        confirmLabel="Có, xoá"
        cancelLabel="Không"
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
      />
    </View>
  );
}
