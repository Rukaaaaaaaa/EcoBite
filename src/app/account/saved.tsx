import { useRouter } from 'expo-router';
import { View } from 'react-native';

import { AppText, EmptyState, ErrorState, Header, Screen, Skeleton } from '@/components/common';
import { RestaurantListCard } from '@/components/restaurant';
import { Radius, Spacing } from '@/constants';
import { useFavorites, useSavedRestaurants } from '@/features/discovery';
import { useBack } from '@/hooks';
import { getRestaurantImage } from '@/media/images';

/**
 * "Nhà hàng đã lưu" (reference 3.10), opened from Account: the restaurants the
 * account gave a heart. The hearts are the account's saved favourites (D-32), so
 * the list is the same after a reload and on another device. Tapping a heart here
 * takes the restaurant off the list.
 */
export default function SavedRestaurantsScreen() {
  const router = useRouter();
  const goBack = useBack('/account');
  const { restaurants, status, reload } = useSavedRestaurants();
  const favorites = useFavorites();

  return (
    <Screen header={<Header title="Nhà hàng đã lưu" onBack={goBack} />} safeBottom>
      {status === 'error' ? (
        <View style={{ minHeight: 320 }}>
          <ErrorState title="Không tải được nhà hàng" message="Kiểm tra kết nối rồi thử lại nhé." primaryAction={{ label: 'Thử lại', onPress: reload }} />
        </View>
      ) : status === 'loading' ? (
        <View style={{ gap: Spacing.s11, paddingTop: Spacing.md }}>
          {[0, 1].map((i) => (
            <Skeleton key={i} height={94} radius={Radius.card} />
          ))}
        </View>
      ) : restaurants.length === 0 ? (
        <EmptyState
          icon="heart"
          title="Chưa lưu nhà hàng nào"
          message="Chạm biểu tượng trái tim ở một nhà hàng để lưu quán vào đây."
          primaryAction={{ label: 'Xem nhà hàng gần bạn', onPress: () => router.navigate('/nearby') }}
        />
      ) : (
        <View style={{ gap: Spacing.s11, paddingTop: Spacing.md, paddingBottom: Spacing.xl }}>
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
              favorite
              onToggleFavorite={() => favorites.toggle('restaurant', listing.restaurant.id)}
              onPress={() => router.push({ pathname: '/restaurant/[id]', params: { id: listing.restaurant.id } })}
            />
          ))}
          <AppText variant="caption" color="textFaint" style={{ textAlign: 'center', paddingTop: Spacing.lg }}>
            Chạm trái tim lần nữa để bỏ lưu quán.
          </AppText>
        </View>
      )}
    </Screen>
  );
}
