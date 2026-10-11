import { useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AppText, ErrorState, Header, Icon, Screen, Skeleton } from '@/components/common';
import { CategoryTile } from '@/components/restaurant';
import { CategoryGrid, Colors, HomeLayout } from '@/constants';
import { useCategories } from '@/features/discovery';

/**
 * "Danh mục món ăn" (Figma 24:1231), opened from Home. A hidden screen of the tab
 * navigator, so the bottom tabs ("Trang chủ" active) and the AI orb stay visible.
 * Choosing a category opens its restaurants (`/category/[id]`). Every count comes from
 * `useCategories` (the catalog that was loaded).
 */
export default function CategoriesScreen() {
  const router = useRouter();
  const { bagCount, restaurantCount, categories, cityName, status, reload } = useCategories();
  const backToHome = () => router.navigate('/home');
  const rows = Array.from({ length: Math.ceil(categories.length / CategoryGrid.columns) }, (_, i) =>
    categories.slice(i * CategoryGrid.columns, (i + 1) * CategoryGrid.columns),
  );

  return (
    <Screen header={<Header title="Danh mục món ăn" onBack={backToHome} />} contentStyle={{ paddingBottom: HomeLayout.bottomPadding }}>
      {status === 'loading' ? (
        <View style={{ gap: CategoryGrid.rowGap, paddingTop: 6 }}>
          <Skeleton width={220} height={36} />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={CategoryGrid.tile + 36} radius={CategoryGrid.tileRadius} />
          ))}
        </View>
      ) : status === 'error' ? (
        <View style={{ minHeight: 320 }}>
          <ErrorState
            title="Không tải được danh mục"
            message="Kiểm tra kết nối rồi thử lại nhé."
            primaryAction={{ label: 'Thử lại', onPress: reload }}
          />
        </View>
      ) : (
        <View style={{ paddingTop: 6 }}>
          <AppText variant="muted" color="textMuted">
            Đang có{' '}
            <AppText variant="rowTitle" color="text" style={{ fontSize: 13 }}>
              {bagCount} túi
            </AppText>
            {'\n'}từ {restaurantCount} nhà hàng quanh {cityName}.
          </AppText>

          <View style={{ gap: CategoryGrid.rowGap, paddingTop: 22 }}>
            {rows.map((row) => (
              <View key={row[0].category.id} style={{ flexDirection: 'row', gap: CategoryGrid.gutter }}>
                {row.map(({ category, icon, restaurantCount: count }) => (
                  <CategoryTile
                    key={category.id}
                    label={category.name}
                    icon={icon}
                    countLabel={`${count} quán`}
                    onPress={() => router.navigate({ pathname: '/category/[id]', params: { id: category.id } })}
                  />
                ))}
                {Array.from({ length: CategoryGrid.columns - row.length }, (_, i) => (
                  <View key={i} style={{ flex: 1 }} />
                ))}
              </View>
            ))}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hỏi EcoBite AI"
            onPress={() => router.push('/ai')}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              marginTop: 26,
              padding: 14,
              borderRadius: CategoryGrid.hintRadius,
              backgroundColor: Colors.mint,
            }}>
            <View
              style={{
                width: CategoryGrid.hintIconTile,
                height: CategoryGrid.hintIconTile,
                borderRadius: CategoryGrid.hintIconRadius,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: Colors.white,
              }}>
              <Icon name="leaf" size={20} color={Colors.primaryDark} />
            </View>
            <AppText variant="caption" color="primaryText" style={{ flex: 1, fontSize: 12, lineHeight: 18 }}>
              Không rõ muốn ăn gì?{' '}
              <AppText variant="label" color="primaryDark" style={{ fontSize: 12, lineHeight: 18 }}>
                Hỏi EcoBite AI
              </AppText>{' '}
              — chạm quả cầu ở góc màn hình.
            </AppText>
          </Pressable>
        </View>
      )}
    </Screen>
  );
}
