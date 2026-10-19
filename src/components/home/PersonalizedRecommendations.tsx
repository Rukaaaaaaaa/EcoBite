import { Image } from 'expo-image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, EmptyState, FoodImage, Icon, Skeleton } from '@/components/common';
import { Colors, HomeLayout } from '@/constants';
import { useFavorites } from '@/features/discovery/favorites-store';
import { getForYouCopy, type ForYouCardData, type ForYouMode } from '@/features/personalization/for-you-logic';
import { isRowVisible, visibleCardIndexes, type Viewport } from '@/features/personalization/visibility';
import { getFoodBagImage } from '@/media/images';
import { formatDistance, formatMoney } from '@/utils/format';

const assets = {
  sparkles: require('../../../assets/images/recommendations/08ee5.svg'),
  pill: require('../../../assets/images/recommendations/0cce5.png'),
  arrow: require('../../../assets/images/recommendations/142ac.svg'),
  pin: require('../../../assets/images/recommendations/03e4e.svg'),
  leaf: require('../../../assets/images/recommendations/9cd67.svg'),
  heart: require('../../../assets/images/recommendations/758e7.svg'),
  info: require('../../../assets/images/recommendations/c13ef.svg'),
  footerLeaf: require('../../../assets/images/recommendations/c7f4f.svg'),
};

/** Cards shown before "Xem tất cả". Only cards that are really on screen are reported as seen, so this is also the most that can be counted. */
export const COLLAPSED_CARDS = 3;
const CARD_WIDTH = 122;
const CARD_GAP = 6;
const ROW_PADDING = 5;

export function PersonalizedRecommendations({ cards, mode, degraded, pending, viewport, onVisibleChange, onOpen, onRetry }: {
  cards: ForYouCardData[];
  mode: ForYouMode;
  degraded: boolean;
  pending: boolean;
  /** Home's scroll position, so a panel below the fold is not counted as seen. */
  viewport: Viewport;
  /** Called with the ids of the cards on screen right now (an empty list when none is). */
  onVisibleChange: (bagIds: string[]) => void;
  onOpen: (bagId: string) => void;
  onRetry: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const favorites = useFavorites();
  const copy = getForYouCopy(mode, degraded);
  const shown = useMemo(() => (expanded ? cards : cards.slice(0, COLLAPSED_CARDS)), [expanded, cards]);

  // Geometry lives in a ref: scrolling must not re-render the panel, only (maybe) report.
  const geometry = useRef({ panelY: 0, rowY: 0, rowWidth: 0, rowHeight: 0, scrollX: 0 });
  const recompute = useCallback(() => {
    const g = geometry.current;
    const home = viewport.get();
    if (shown.length === 0 || g.rowWidth === 0 || g.rowHeight === 0 || !isRowVisible({ top: g.panelY + g.rowY, height: g.rowHeight, scrollY: home.scrollY, viewportHeight: home.height })) {
      return onVisibleChange([]);
    }
    const indexes = visibleCardIndexes({ scrollX: g.scrollX, viewportWidth: g.rowWidth, cardWidth: CARD_WIDTH, gap: CARD_GAP, paddingLeft: ROW_PADDING, count: shown.length });
    onVisibleChange(indexes.map((i) => shown[i].bag.id));
  }, [shown, viewport, onVisibleChange]);

  useEffect(() => {
    recompute();
    return viewport.subscribe(recompute);
  }, [recompute, viewport]);

  const onPanelLayout = (e: LayoutChangeEvent) => {
    geometry.current.panelY = e.nativeEvent.layout.y;
    recompute();
  };
  const onRowLayout = (e: LayoutChangeEvent) => {
    const { y, width, height } = e.nativeEvent.layout;
    Object.assign(geometry.current, { rowY: y, rowWidth: width, rowHeight: height });
    recompute();
  };
  const onRowScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    geometry.current.scrollX = e.nativeEvent.contentOffset.x;
    recompute();
  };

  return (
    <View style={styles.panel} onLayout={onPanelLayout}>
      <View style={styles.header}>
        <View style={styles.row}>
          <Image source={assets.sparkles} style={{ width: 26, height: 26 }} />
          <View style={{ width: 120, height: 25, justifyContent: 'center', alignItems: 'center' }}>
            <Image source={assets.pill} style={StyleSheet.absoluteFill} />
            <AppText style={{ fontSize: 10, fontWeight: '800', letterSpacing: 0.55 }} color="primaryText">{copy.pill}</AppText>
          </View>
        </View>
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <AppText variant="heading" color="primaryText" style={{ fontSize: 18.5 }}>{copy.title}</AppText>
          {cards.length > COLLAPSED_CARDS && <Pressable accessibilityRole="button" onPress={() => setExpanded(!expanded)} style={styles.row}>
            <AppText color="primaryDark" style={{ fontSize: 12 }}>{expanded ? 'Thu gọn' : 'Xem tất cả'}</AppText>
            <Image source={assets.arrow} style={{ width: 14, height: 12 }} />
          </Pressable>}
        </View>
        <AppText variant="caption" color="textMuted">{copy.subtitle}</AppText>
      </View>
      {pending ? <Skeleton width="100%" height={166} radius={12} /> : cards.length === 0 ? <EmptyState title="Chưa có món đang bán" message="Hãy quay lại sau để khám phá món mới nhé." /> : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollEventThrottle={100} onLayout={onRowLayout} onScroll={onRowScroll} contentContainerStyle={{ gap: CARD_GAP, paddingHorizontal: ROW_PADDING }}>
          {shown.map(({ bag, restaurant, reason }) => (
            <View key={bag.id} style={styles.card}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Xem ${bag.name}`} onPress={() => onOpen(bag.id)}>
                <FoodImage art={bag.art} image={getFoodBagImage(bag.id)} height={74} radius={0} />
                <View style={{ padding: 6, gap: 5 }}>
                  <AppText numberOfLines={1} style={{ fontSize: 11, fontWeight: '800' }}>{bag.name}</AppText>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <Image source={assets.pin} style={{ width: 8, height: 10 }} />
                    <AppText numberOfLines={1} color="textMuted" style={{ fontSize: 8, flex: 1 }}>{restaurant.name}{restaurant.distanceKm != null ? ` · ${formatDistance(restaurant.distanceKm)}` : ''}</AppText>
                  </View>
                  <AppText variant="price" style={{ fontSize: 12.5 }}>{formatMoney(bag.price)}</AppText>
                  <View style={styles.tag}><Image source={assets.leaf} style={{ width: 11, height: 11 }} /><AppText numberOfLines={1} color="primaryText" style={{ fontSize: 8.5, flexShrink: 1 }}>{reason}</AppText></View>
                </View>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Yêu thích ${restaurant.name}`} accessibilityState={{ selected: favorites.isFavorite('restaurant', restaurant.id) }} hitSlop={10} onPress={() => favorites.toggle('restaurant', restaurant.id)} style={styles.heart}>
                {favorites.isFavorite('restaurant', restaurant.id) ? <Icon name="heartFilled" size={12} color={Colors.danger} /> : <Image source={assets.heart} style={{ width: 12, height: 11 }} />}
              </Pressable>
            </View>
          ))}
        </ScrollView>
      )}
      <View style={[styles.row, styles.footer]}>
        <Image source={assets.info} style={{ width: 15, height: 15 }} />
        <AppText color="textMuted" style={{ fontSize: 10.5, flex: 1 }}>{pending ? 'Đang cập nhật sở thích của bạn…' : copy.footer}</AppText>
        {degraded ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Thử tải lại gợi ý" hitSlop={8} onPress={onRetry}><AppText color="primaryDark" style={{ fontSize: 10.5 }}>Thử lại</AppText></Pressable>
        ) : <Image source={assets.footerLeaf} style={{ width: 17, height: 17 }} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { marginHorizontal: HomeLayout.gutter, marginTop: 12, paddingVertical: 11, gap: 10, borderRadius: 18, borderWidth: 1, borderColor: '#cfe9d4', backgroundColor: '#edf9ef' },
  header: { paddingHorizontal: 16, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { width: CARD_WIDTH, borderRadius: 12, overflow: 'hidden', backgroundColor: Colors.white, borderWidth: 1, borderColor: '#edf3ee' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderRadius: 999, backgroundColor: '#e4f6e7', paddingHorizontal: 7, paddingVertical: 4 },
  heart: { position: 'absolute', right: 6, top: 6, width: 23, height: 23, borderRadius: 12, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: 16 },
});
