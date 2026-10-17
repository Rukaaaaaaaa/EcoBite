import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { AppText, EmptyState, ErrorState, Header, Screen, Skeleton } from '@/components/common';
import { CategoryButton, RestaurantListCard } from '@/components/restaurant';
import { SearchControls, SearchFilterSheet, SearchSortSheet } from '@/components/search';
import { HomeLayout, Radius, Spacing } from '@/constants';
import { CATEGORY_QUICK_PRICE, CATEGORY_SORT_OPTIONS, useCategoryBrowse } from '@/features/discovery';
import { getRestaurantImage } from '@/media/images';
import {
  SEARCH_DISTANCE_OPTIONS,
  SEARCH_PRICE_RANGES,
  TOP_RATED_MIN,
  emptySearchFilters,
  formatPriceInput,
  getPriceRangeError,
  matchPriceRange,
  setPriceBound,
  setPriceRange,
} from '@/utils/search-refine';

const DISTANCE_OPTIONS = SEARCH_DISTANCE_OPTIONS.map((o) => ({
  key: o.km,
  label: o.label,
}));
const PRICE_OPTIONS = SEARCH_PRICE_RANGES.map((o) => ({
  key: o.key,
  label: o.label,
}));

/**
 * A category's restaurants (Figma 24:1369), opened from "Danh mục món ăn". A hidden
 * screen of the tab navigator like `/categories`, so the tabs and the AI orb stay.
 * The category row switches category in place; back returns to "Danh mục món ăn".
 * The category row and the filter chips are pinned under the title: only the list scrolls.
 */
export default function CategoryScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const browse = useCategoryBrowse(id);
  const [sheet, setSheet] = useState<'filter' | 'sort' | null>(null);
  const backToCategories = () => router.navigate('/categories');
  const { category, restaurants, status } = browse;
  const showControls = status === 'ready' && category !== null;

  return (
    <Screen
      padded={false}
      header={
        <View>
          <Header title={category?.name ?? 'Danh mục'} onBack={backToCategories} />
          {showControls ? (
            <>
              {/* flexGrow 0: a horizontal ScrollView otherwise stretches to fill the column. */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ flexGrow: 0 }}
                contentContainerStyle={{
                  paddingHorizontal: HomeLayout.gutter,
                  paddingTop: Spacing.md,
                  paddingBottom: 2,
                  gap: Spacing.xs,
                }}>
                {browse.categoryRow.map((item) => (
                  <View key={item.category.id} style={{ width: 68, flexDirection: 'row' }}>
                    <CategoryButton
                      label={item.category.name}
                      icon={item.icon}
                      selected={item.category.id === category.id}
                      onPress={() => router.setParams({ id: item.category.id })}
                    />
                  </View>
                ))}
              </ScrollView>
              <View
                style={{
                  paddingHorizontal: HomeLayout.gutter,
                  paddingTop: Spacing.md,
                  paddingBottom: Spacing.s11,
                }}>
                <SearchControls
                  filterCount={browse.filterCount}
                  sortLabel={browse.sortLabel}
                  sortActive={browse.sortActive}
                  onlyAvailable={browse.onlyAvailable}
                  quickPriceLabel={CATEGORY_QUICK_PRICE.label}
                  quickPriceActive={browse.underQuickPrice}
                  onOpenFilter={() => setSheet('filter')}
                  onOpenSort={() => setSheet('sort')}
                  onToggleAvailable={browse.toggleAvailable}
                  onToggleQuickPrice={browse.toggleQuickPrice}
                />
              </View>
            </>
          ) : null}
        </View>
      }
      contentStyle={{ paddingBottom: HomeLayout.bottomPadding }}>
      {status === 'error' ? (
        <View style={{ minHeight: 320, paddingHorizontal: HomeLayout.gutter }}>
          <ErrorState
            title="Không tải được nhà hàng"
            message="Kiểm tra kết nối rồi thử lại nhé."
            primaryAction={{ label: 'Thử lại', onPress: browse.reload }}
          />
        </View>
      ) : status === 'loading' ? (
        <View
          style={{
            gap: Spacing.s11,
            paddingHorizontal: HomeLayout.gutter,
            paddingTop: Spacing.md,
          }}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={94} radius={Radius.card} />
          ))}
        </View>
      ) : !category ? (
        <View style={{ minHeight: 320, paddingHorizontal: HomeLayout.gutter }}>
          <EmptyState
            title="Không tìm thấy danh mục"
            message="Danh mục này không còn nữa. Chọn danh mục khác nhé."
            primaryAction={{ label: 'Xem danh mục', onPress: backToCategories }}
          />
        </View>
      ) : (
        <View style={{ paddingHorizontal: HomeLayout.gutter, gap: Spacing.s11 }}>
          {restaurants.length === 0 ? (
            <View style={{ minHeight: 300 }}>
              <EmptyState
                title="Chưa có nhà hàng nào"
                message={
                  browse.refined
                    ? 'Không có nhà hàng khớp bộ lọc hiện tại. Bỏ bớt bộ lọc để xem thêm quán.'
                    : 'Danh mục này chưa có nhà hàng. Thử danh mục khác nhé.'
                }
                primaryAction={
                  browse.refined ? { label: 'Xoá bộ lọc', onPress: browse.resetRefinements } : { label: 'Xem danh mục', onPress: backToCategories }
                }
              />
            </View>
          ) : (
            <>
              <AppText variant="label" color="textFaint">
                {browse.countLine}
              </AppText>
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
                  onPress={() =>
                    router.push({
                      pathname: '/restaurant/[id]',
                      params: { id: listing.restaurant.id },
                    })
                  }
                />
              ))}
            </>
          )}
        </View>
      )}

      <SearchSortSheet
        visible={sheet === 'sort'}
        options={CATEGORY_SORT_OPTIONS}
        value={browse.sort}
        onSelect={(key) => {
          browse.setSort(key);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <SearchFilterSheet
        visible={sheet === 'filter'}
        priceOptions={PRICE_OPTIONS}
        distanceOptions={DISTANCE_OPTIONS}
        price={matchPriceRange(browse.filters)}
        minPriceText={formatPriceInput(browse.filters.minPrice)}
        maxPriceText={formatPriceInput(browse.filters.maxPrice)}
        priceError={getPriceRangeError(browse.filters)}
        distanceKm={browse.filters.maxDistanceKm}
        topRatedOnly={browse.filters.topRatedOnly}
        topRatedLabel={`Đánh giá từ ${TOP_RATED_MIN.toString().replace('.', ',')} sao`}
        resultCount={restaurants.length}
        onPrice={(key) => browse.setFilters((f) => setPriceRange(f, key))}
        onMinPriceText={(text) => browse.setFilters((f) => setPriceBound(f, 'minPrice', text))}
        onMaxPriceText={(text) => browse.setFilters((f) => setPriceBound(f, 'maxPrice', text))}
        onDistance={(maxDistanceKm) => browse.setFilters((f) => ({ ...f, maxDistanceKm }))}
        onTopRated={(topRatedOnly) => browse.setFilters((f) => ({ ...f, topRatedOnly }))}
        onReset={() => browse.setFilters(emptySearchFilters)}
        onClose={() => setSheet(null)}
      />
    </Screen>
  );
}
