import { useRouter } from 'expo-router';
import { View } from 'react-native';

import { EmptyState, ErrorState, Header, Screen, Skeleton } from '@/components/common';
import { RestaurantListCard } from '@/components/restaurant';
import { HomeLayout, Radius, Spacing } from '@/constants';
import { usePopularBags } from '@/features/discovery';
import { getFoodBagImage } from '@/media/images';

/**
 * "Phổ biến hôm nay", opened by "Xem tất cả" of that section on Home: every bag that
 * can still be bought, in Home's order, as a list. A hidden screen of the tab navigator
 * like "Nhà hàng gần bạn", so the tabs ("Trang chủ" active) and the AI orb stay visible.
 */
export default function PopularBagsScreen() {
  const router = useRouter();
  const { bags, status, reload } = usePopularBags();
  const backToHome = () => router.navigate('/home');

  return (
    <Screen header={<Header title="Phổ biến hôm nay" onBack={backToHome} />} contentStyle={{ paddingBottom: HomeLayout.bottomPadding }}>
      {status === 'error' ? (
        <View style={{ minHeight: 320 }}>
          <ErrorState title="Không tải được túi" message="Kiểm tra kết nối rồi thử lại nhé." primaryAction={{ label: 'Thử lại', onPress: reload }} />
        </View>
      ) : status === 'loading' ? (
        <View style={{ gap: Spacing.s11, paddingTop: Spacing.md }}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={94} radius={Radius.card} />
          ))}
        </View>
      ) : bags.length === 0 ? (
        <View style={{ minHeight: 320 }}>
          <EmptyState
            title="Hôm nay đã hết túi"
            message="Các quán đã bán hết túi hôm nay. Quay lại sau nhé."
            primaryAction={{ label: 'Về trang chủ', onPress: backToHome }}
          />
        </View>
      ) : (
        <View style={{ gap: Spacing.s11, paddingTop: Spacing.md }}>
          {bags.map(({ bag, subtitle }) => (
            <RestaurantListCard
              key={bag.id}
              name={bag.name}
              art={bag.art}
              image={getFoodBagImage(bag.id)}
              subtitle={subtitle}
              price={bag.price}
              originalPrice={bag.originalPrice}
              onPress={() => router.push({ pathname: '/food-bag/[id]', params: { id: bag.id } })}
            />
          ))}
        </View>
      )}
    </Screen>
  );
}
