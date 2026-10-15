import { useRouter } from 'expo-router';
import { View } from 'react-native';

import { AppText, EmptyState, ErrorState, Header, Screen, Skeleton } from '@/components/common';
import { RestaurantListCard } from '@/components/restaurant';
import { HomeLayout, Radius, Spacing } from '@/constants';
import { useFavorites, useNearbyRestaurants } from '@/features/discovery';
import { getRestaurantImage } from '@/media/images';

/**
 * "Nhà hàng gần bạn" (Figma 41:7), opened by "Xem tất cả" of that section on Home:
 * every restaurant as a list, each with its favourite heart. A hidden screen of the
 * tab navigator, so the tabs ("Trang chủ" active) and the AI orb stay visible.
 */
export default function NearbyRestaurantsScreen() {
  const router = useRouter();
  const { restaurants, status, reload } = useNearbyRestaurants();
  const favorites = useFavorites();
  const backToHome = () => router.navigate('/home');

  return (
    <Screen header={<Header title="Nhà hàng gần bạn" onBack={backToHome} />} contentStyle={{ paddingBottom: HomeLayout.bottomPadding }}>
      {status === 'error' ? (
        <View style={{ minHeight: 320 }}>
          <ErrorState
            title="Không tải được nhà hàng"
            message="Kiểm tra kết nối rồi thử lại nhé."
            primaryAction={{ label: 'Thử lại', onPress: reload }}
          />
        </View>
      ) : status === 'loading' ? (
        <View style={{ gap: Spacing.s11, paddingTop: Spacing.md }}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={94} radius={Radius.card} />
          ))}
        </View>
      ) : restaurants.length === 0 ? (
        <View style={{ minHeight: 320 }}>
          <EmptyState
            title="Chưa có nhà hàng nào"
            message="Hiện chưa có nhà hàng nào quanh bạn. Quay lại sau nhé."
            primaryAction={{ label: 'Về trang chủ', onPress: backToHome }}
          />
        </View>
      ) : (
        <View style={{ gap: Spacing.s11, paddingTop: Spacing.md }}>
          {restaurants.map(({ listing, subtitle }) => (
            <RestaurantListCard
              key={listing.restaurant.id}
              name={listing.restaurant.name}
              art={listing.restaurant.art}
              image={getRestaurantImage(listing.restaurant.id)}
              subtitle={subtitle}
              price={listing.featuredBag?.price}
              originalPrice={listing.featuredBag?.originalPrice}
              soldOut={listing.soldOut}
              favorite={favorites.isFavorite('restaurant', listing.restaurant.id)}
              onToggleFavorite={() => favorites.toggle('restaurant', listing.restaurant.id)}
              onPress={() => router.push({ pathname: '/restaurant/[id]', params: { id: listing.restaurant.id } })}
            />
          ))}
          <AppText variant="caption" color="textFaint" style={{ textAlign: 'center', paddingTop: Spacing.lg }}>
            Chạm biểu tượng trái tim để lưu quán bạn yêu thích.
          </AppText>
        </View>
      )}
    </Screen>
  );
}
