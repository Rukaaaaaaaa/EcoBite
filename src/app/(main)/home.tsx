import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, ScrollView, View } from 'react-native';

import { AppText, EmptyState, ErrorState, Icon, Screen, SearchBar, Skeleton } from '@/components/common';
import { PopularBagCard } from '@/components/food-bag';
import { HomeHeader, HomeLink, HomeSectionHeader, ImpactBanner } from '@/components/home';
import { CategoryButton, HeroBanner, NearbyRestaurantCard } from '@/components/restaurant';
import { Colors, HomeLayout, Radius, Spacing } from '@/constants';
import { APP_CITY } from '@/constants/policy';
import { useFavorites, useHome } from '@/features/discovery';
import { getFoodBagImage, getHomeHeroImage, getRestaurantImage } from '@/media/images';
import { ALL_CATEGORY_ID } from '@/utils/restaurant-listing';
import { useDistanceOrigin } from '@/features/location';
import { createViewport } from '@/features/personalization';
import { isBackendEnabled } from '@/services/http/client';
import { NEARBY_RADIUS_KM } from '@/utils/nearby';
import { PersonalizedRecommendations } from '@/components/home/PersonalizedRecommendations';

const ROW_GAP = 12;

/**
 * 06 Home (reference 3.1, redesigned to the provided Home reference): header, hero with a
 * real food photo, search bar, six illustrated categories, "Nhà hàng gần bạn" (horizontal
 * photo cards), "Phổ biến hôm nay" (horizontal bag cards) and the impact banner. All data
 * comes from `useHome`; nothing here filters or sorts.
 */
export default function HomeScreen() {
  const router = useRouter();
  const { area, homeCategories, categoryId, setCategoryId, restaurants, popularBags, recommendedBags, forYou, status, reload } = useHome();
  const favorites = useFavorites();
  const origin = useDistanceOrigin();

  const openRestaurant = (id: string) => router.push({ pathname: '/restaurant/[id]', params: { id } });
  const openBag = (id: string) => router.push({ pathname: '/food-bag/[id]', params: { id } });
  // The impression id exists only for a card the backend stored as shown; without it the tap simply carries none.
  const openForYouBag = (id: string) => {
    const impressionId = forYou.impressionIdFor(id);
    router.push({ pathname: '/food-bag/[id]', params: impressionId ? { id, impressionId, surface: 'home' } : { id } });
  };
  const openSearch = () => router.push('/search');
  // Home's scroll position, shared with the recommendations panel so a panel below the fold is not counted as seen.
  const viewport = useMemo(() => createViewport(), []);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => viewport.set({ scrollY: e.nativeEvent.contentOffset.y });
  const onLayout = (e: LayoutChangeEvent) => viewport.set({ height: e.nativeEvent.layout.height });

  return (
    <View style={{ flex: 1 }}>
      <Screen padded={false} scroll={false}>
        <ScrollView showsVerticalScrollIndicator={false} scrollEventThrottle={100} onScroll={onScroll} onLayout={onLayout} contentContainerStyle={{ paddingBottom: HomeLayout.bottomPadding }}>
          <HomeHeader />

          <View style={{ paddingHorizontal: HomeLayout.gutter }}>
            <HeroBanner image={getHomeHeroImage()} />
          </View>
          <SearchBar
            placeholder="Tìm kiếm món ăn, nhà hàng..."
            onPress={openSearch}
            style={{ marginHorizontal: HomeLayout.gutter, marginTop: 14, borderRadius: Radius.pill }}
          />

          <View style={{ paddingHorizontal: HomeLayout.gutter, paddingTop: 14 }}>
            <HomeLink label="Danh mục món ăn" onPress={() => router.navigate('/categories')} />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: HomeLayout.gutter, paddingTop: 10, paddingBottom: 2, gap: Spacing.xs }}>
            {homeCategories.map(({ category, icon }) => (
              <View key={category.id} style={{ width: 68, flexDirection: 'row' }}>
                <CategoryButton label={category.name} icon={icon} selected={category.id === categoryId} onPress={() => setCategoryId(category.id)} />
              </View>
            ))}
          </ScrollView>

          {status !== 'error' && (
            <PersonalizedRecommendations
              cards={forYou.cards}
              mode={forYou.mode}
              degraded={forYou.degraded}
              pending={status === 'loading' || forYou.pending}
              viewport={viewport}
              onVisibleChange={forYou.observeVisible}
              onOpen={openForYouBag}
              onRetry={forYou.reload}
            />
          )}

          <View style={{ paddingTop: HomeLayout.sectionGap, gap: 10 }}>
            <View style={{ paddingHorizontal: HomeLayout.gutter, gap: 3 }}>
              <HomeSectionHeader title="Nhà hàng gần bạn" actionLabel="Xem tất cả" onActionPress={() => router.navigate('/nearby')} />
              <View accessibilityLabel={`Khu vực: ${area?.name ?? APP_CITY}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Icon name="pin" size={12} color={Colors.primary} />
                <AppText variant="caption" color="textMuted" style={{ fontSize: 11 }}>
                  {area ? `${area.name}, ${area.city}` : APP_CITY} · bạn tự đến quán nhận túi
                </AppText>
              </View>
            </View>

            {status === 'loading' ? (
              <View style={{ flexDirection: 'row', gap: ROW_GAP, paddingHorizontal: HomeLayout.gutter }}>
                {[0, 1].map((i) => (
                  <Skeleton key={i} width={HomeLayout.restaurantCardWidth} height={250} radius={Radius.card} />
                ))}
              </View>
            ) : status === 'error' ? (
              <View style={{ minHeight: 280, paddingHorizontal: HomeLayout.gutter }}>
                <ErrorState
                  title="Không tải được nhà hàng"
                  message="Kiểm tra kết nối rồi thử lại nhé."
                  primaryAction={{ label: 'Thử lại', onPress: reload }}
                />
              </View>
            ) : restaurants.length === 0 ? (
              <View style={{ minHeight: 300, paddingHorizontal: HomeLayout.gutter }}>
                <EmptyState
                  title={isBackendEnabled ? 'Chưa có món gần bạn' : 'Chưa có nhà hàng nào'}
                  message={isBackendEnabled ? (origin ? `Chưa có túi đang bán trong ${NEARBY_RADIUS_KM} km tại nhà hàng có vị trí đã xác nhận. Bạn vẫn có thể tìm quán khác bằng ô tìm kiếm.` : 'Cho phép GPS hoặc lưu địa chỉ trong tài khoản để tìm món gần bạn.') : 'Danh mục này chưa có nhà hàng có túi hôm nay. Thử danh mục khác nhé.'}
                  primaryAction={{ label: 'Xem tất cả nhà hàng', onPress: () => setCategoryId(ALL_CATEGORY_ID) }}
                />
              </View>
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: HomeLayout.gutter, paddingVertical: 4, gap: ROW_GAP }}>
                {restaurants.map(({ restaurant, featuredBag, pickupWindowLabel, soldOut }) => (
                  <NearbyRestaurantCard
                    key={restaurant.id}
                    name={restaurant.name}
                    art={restaurant.art}
                    image={getRestaurantImage(restaurant.id)}
                    rating={restaurant.rating}
                    ratingCount={restaurant.ratingCount}
                    distanceKm={restaurant.distanceKm}
                    walkMinutes={restaurant.walkMinutes}
                    pickupWindowLabel={pickupWindowLabel}
                    price={featuredBag?.price}
                    originalPrice={featuredBag?.originalPrice}
                    soldOut={soldOut}
                    favorite={favorites.isFavorite('restaurant', restaurant.id)}
                    onToggleFavorite={() => favorites.toggle('restaurant', restaurant.id)}
                    onPress={() => openRestaurant(restaurant.id)}
                  />
                ))}
              </ScrollView>
            )}
          </View>

          {status === 'ready' && popularBags.length > 0 ? (
            <View style={{ paddingTop: HomeLayout.sectionGap, gap: 10 }}>
              <View style={{ paddingHorizontal: HomeLayout.gutter }}>
                <HomeSectionHeader title="Phổ biến hôm nay" actionLabel="Xem tất cả" onActionPress={() => router.navigate('/popular')} />
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: HomeLayout.gutter, paddingVertical: 4, gap: ROW_GAP - 2 }}>
                {popularBags.map(({ bag, restaurant }) => (
                  <PopularBagCard
                    key={bag.id}
                    name={bag.name}
                    summary={bag.summary}
                    restaurantName={restaurant.name}
                    rating={restaurant.rating}
                    art={bag.art}
                    image={getFoodBagImage(bag.id)}
                    price={bag.price}
                    originalPrice={bag.originalPrice}
                    onPress={() => openBag(bag.id)}
                  />
                ))}
              </ScrollView>
            </View>
          ) : null}

          <View style={{ paddingTop: HomeLayout.sectionGap, gap: 10 }}>
            <View style={{ paddingHorizontal: HomeLayout.gutter, gap: 3 }}>
              <HomeSectionHeader title="Các món bạn có thể thích" />
              <AppText variant="caption" color="textMuted">Khám phá món ăn và túi bất ngờ đang bán</AppText>
            </View>
            {status === 'loading' ? (
              <View style={{ flexDirection: 'row', gap: ROW_GAP, paddingHorizontal: HomeLayout.gutter }}>
                {[0, 1].map((i) => <Skeleton key={i} width={HomeLayout.bagCardWidth} height={250} radius={Radius.card} />)}
              </View>
            ) : status === 'error' ? (
              <View style={{ paddingHorizontal: HomeLayout.gutter }}>
                <ErrorState title="Không tải được món gợi ý" message="Kiểm tra kết nối rồi thử lại nhé." primaryAction={{ label: 'Thử lại', onPress: reload }} />
              </View>
            ) : recommendedBags.length === 0 ? (
              <View style={{ paddingHorizontal: HomeLayout.gutter }}>
                <EmptyState title="Chưa có món gợi ý" message="Hiện chưa có món ăn hoặc túi bất ngờ đang bán. Hãy quay lại sau nhé." />
              </View>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: HomeLayout.gutter, paddingVertical: 4, gap: ROW_GAP - 2 }}>
                {recommendedBags.map(({ bag, restaurant }) => (
                  <PopularBagCard key={bag.id} name={bag.name} summary={bag.summary} restaurantName={restaurant.name} rating={restaurant.rating} art={bag.art} image={getFoodBagImage(bag.id)} price={bag.price} originalPrice={bag.originalPrice} onPress={() => openBag(bag.id)} />
                ))}
              </ScrollView>
            )}
          </View>

          <View style={{ paddingHorizontal: HomeLayout.gutter, paddingTop: HomeLayout.sectionGap }}>
            <ImpactBanner onPress={() => router.navigate('/account')} />
          </View>
        </ScrollView>
      </Screen>
    </View>
  );
}
