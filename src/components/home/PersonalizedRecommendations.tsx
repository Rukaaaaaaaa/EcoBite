import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, EmptyState, ErrorState, FoodImage, Icon, Skeleton } from '@/components/common';
import { Colors, HomeLayout } from '@/constants';
import { useFavorites } from '@/features/discovery/favorites-store';
import type { PersonalizedBag } from '@/features/discovery/personalized-logic';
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

export function PersonalizedRecommendations({ items, status, historyStatus, onOpen, onRetry }: {
  items: PersonalizedBag[];
  status: 'loading' | 'ready' | 'error';
  historyStatus: 'loading' | 'ready' | 'error';
  onOpen: (id: string) => void;
  onRetry: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const favorites = useFavorites();
  const hasPreferences = items.some((item) => item.personalized);
  return (
    <View style={styles.panel}>
      <View style={styles.header}>
        <View style={styles.row}>
          <Image source={assets.sparkles} style={{ width: 26, height: 26 }} />
          <View style={{ width: 120, height: 25, justifyContent: 'center', alignItems: 'center' }}>
            <Image source={assets.pill} style={StyleSheet.absoluteFill} />
            <AppText style={{ fontSize: 10, fontWeight: '800', letterSpacing: 0.55 }} color="primaryText">AI CÁ NHÂN HÓA</AppText>
          </View>
        </View>
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <AppText variant="heading" color="primaryText" style={{ fontSize: 18.5 }}>Dành riêng cho bạn</AppText>
          {items.length > 3 && <Pressable accessibilityRole="button" onPress={() => setExpanded(!expanded)} style={styles.row}>
            <AppText color="primaryDark" style={{ fontSize: 12 }}>{expanded ? 'Thu gọn' : 'Xem tất cả'}</AppText>
            <Image source={assets.arrow} style={{ width: 14, height: 12 }} />
          </Pressable>}
        </View>
        <AppText variant="caption" color="textMuted">{hasPreferences ? 'Gợi ý từ món yêu thích và thói quen đặt món của bạn' : 'Khám phá món ngon · lưu yêu thích để nhận gợi ý phù hợp hơn'}</AppText>
      </View>
      {status === 'loading' ? <Skeleton width="100%" height={166} radius={12} /> : status === 'error' ? <ErrorState title="Chưa tải được món gợi ý" primaryAction={{ label: 'Thử lại', onPress: onRetry }} /> : items.length === 0 ? <EmptyState title="Chưa có món đang bán" message="Hãy quay lại sau để khám phá món mới nhé." /> : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 5 }}>
          {(expanded ? items : items.slice(0, 3)).map(({ bag, restaurant, reason }) => (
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
        <AppText color="textMuted" style={{ fontSize: 10.5, flex: 1 }}>{historyStatus === 'loading' ? 'Đang cập nhật sở thích của bạn…' : historyStatus === 'error' ? 'Chưa tải được lịch sử · gợi ý từ yêu thích hiện có' : hasPreferences ? 'Cá nhân hóa từ yêu thích và lịch sử mua hàng' : 'Gợi ý khám phá cho lần đặt món tiếp theo'}</AppText>
        <Image source={assets.footerLeaf} style={{ width: 17, height: 17 }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { marginHorizontal: HomeLayout.gutter, marginTop: 12, paddingVertical: 11, gap: 10, borderRadius: 18, borderWidth: 1, borderColor: '#cfe9d4', backgroundColor: '#edf9ef' },
  header: { paddingHorizontal: 16, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { width: 122, borderRadius: 12, overflow: 'hidden', backgroundColor: Colors.white, borderWidth: 1, borderColor: '#edf3ee' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderRadius: 999, backgroundColor: '#e4f6e7', paddingHorizontal: 7, paddingVertical: 4 },
  heart: { position: 'absolute', right: 6, top: 6, width: 23, height: 23, borderRadius: 12, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: 16 },
});
