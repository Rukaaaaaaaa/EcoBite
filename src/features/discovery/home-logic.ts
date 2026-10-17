import type { CategoryIconKey } from '@/constants/home';
import type { Area, Category, FoodBag, Restaurant, RestaurantListing } from '@/types';
import { ALL_CATEGORY_ID, filterByCategory, sortByArea } from '@/utils/restaurant-listing';

export interface HomeView {
  /** The area picked on Select Location (auth session), or null before it was chosen. */
  area: Area | null;
  categoryId: string;
  /** Restaurants to show: filtered by category, the selected area's ones first. */
  restaurants: RestaurantListing[];
}

/**
 * Home content (3.1). With the "Tất cả" category Home exposes all six demo
 * restaurants; the selected area only decides the order (mock location logic,
 * no GPS or distance maths).
 */
export function getHomeView(
  listings: RestaurantListing[],
  area: Area | null,
  categoryId: string = ALL_CATEGORY_ID,
): HomeView {
  return {
    area,
    categoryId,
    restaurants: sortByArea(filterByCategory(listings, categoryId), area?.id),
  };
}

/** The vector illustration of every known category (never a photo). */
const CATEGORY_ICONS: Record<string, CategoryIconKey> = {
  cat_all: 'all',
  cat_rice: 'rice',
  cat_noodle: 'noodle',
  cat_healthy: 'healthy',
  cat_dessert: 'dessert',
  cat_drink: 'drink',
  cat_cake: 'cake',
  cat_vegan: 'vegan',
};

/** A category the app has no drawing for yet (added later in the database) gets the grid. */
export const getCategoryIcon = (categoryId: string): CategoryIconKey => CATEGORY_ICONS[categoryId] ?? 'all';

/** The six categories Home's row shows, in order (reference 1). The others (Bánh, Chay) are on "Danh mục món ăn". */
const HOME_CATEGORY_IDS = ['cat_all', 'cat_rice', 'cat_noodle', 'cat_healthy', 'cat_dessert', 'cat_drink'];

export interface HomeCategory {
  category: Category;
  icon: CategoryIconKey;
}

/**
 * Home's category row: the six fixed ones, plus the selected category when it is not
 * among them (chosen on "Danh mục món ăn"), so the active filter is always visible.
 */
export function getHomeCategories(categories: readonly Category[], selectedId?: string): HomeCategory[] {
  const ids = selectedId && !HOME_CATEGORY_IDS.includes(selectedId) ? [...HOME_CATEGORY_IDS, selectedId] : HOME_CATEGORY_IDS;
  return ids.flatMap((id) => {
    const category = categories.find((c) => c.id === id);
    return category ? [{ category, icon: getCategoryIcon(id) }] : [];
  });
}

export interface CategoryOverviewItem extends HomeCategory {
  /** Restaurants of this category in the catalog ("7 quán"); for "Tất cả": every restaurant. */
  restaurantCount: number;
}

export interface CategoryOverview {
  /** Food bags that can still be bought today, summed over all restaurants ("Đang có 43 túi"). */
  bagCount: number;
  /** Restaurants that still have at least one bag today ("từ 12 nhà hàng"). */
  restaurantCount: number;
  /** Every category of the catalog, "Tất cả" first, in catalog order. */
  categories: CategoryOverviewItem[];
}

/**
 * "Danh mục món ăn" (Figma 24:1231). Every number is counted from the catalog that was
 * loaded (the database when the backend is used): nothing is stored or hard-coded, so
 * the static `Category.count` of the data is not used.
 */
export function getCategoryOverview(listings: readonly RestaurantListing[], categories: readonly Category[]): CategoryOverview {
  const ordered = [...categories].sort((a, b) => Number(b.id === ALL_CATEGORY_ID) - Number(a.id === ALL_CATEGORY_ID));
  return {
    bagCount: listings.reduce((sum, l) => sum + l.availableCount, 0),
    restaurantCount: listings.filter((l) => l.availableCount > 0).length,
    categories: ordered.map((category) => ({
      category,
      icon: getCategoryIcon(category.id),
      restaurantCount:
        category.id === ALL_CATEGORY_ID ? listings.length : listings.filter((l) => l.restaurant.categoryId === category.id).length,
    })),
  };
}

export interface PopularBag {
  bag: FoodBag;
  restaurant: Restaurant;
  /** Whole-number discount vs the original price. */
  discountPercent: number;
}

/**
 * "Phổ biến hôm nay": bags that can still be bought (never a sold-out one), best-rated
 * restaurant first, then the biggest discount, then catalog order. Pure; no new data.
 */
export function getPopularBags(listings: readonly RestaurantListing[], limit: number = 6): PopularBag[] {
  const all = listings.flatMap(({ restaurant, bags }) =>
    bags
      .filter((bag) => bag.left > 0)
      .map((bag) => ({
        bag,
        restaurant,
        discountPercent: bag.originalPrice > 0 ? Math.round(((bag.originalPrice - bag.price) / bag.originalPrice) * 100) : 0,
      })),
  );
  return all
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.restaurant.rating - a.entry.restaurant.rating || b.entry.discountPercent - a.entry.discountPercent || a.index - b.index)
    .slice(0, limit)
    .map(({ entry }) => entry);
}

/** Every popular bag (no cap), for the "Phổ biến hôm nay" list behind Home's "Xem tất cả". */
export const getAllPopularBags = (listings: readonly RestaurantListing[]): PopularBag[] => getPopularBags(listings, Number.POSITIVE_INFINITY);

/** The second line of a bag row: "Bếp Nhà Lá · Còn 3 túi · nhận 17:30 – 19:30". */
export const getPopularBagSubtitle = ({ bag, restaurant }: PopularBag): string =>
  `${restaurant.name} · Còn ${bag.left} túi · nhận ${bag.pickupWindow.label}`;

/**
 * Home-only display order: "Bếp Nhà Lá" (res_01) and "Cơm Niêu Quê" (res_04) trade
 * places in the "Nhà hàng gần bạn" row. Applied on top of `getHomeView` (area first),
 * so the data, search and results ordering are untouched. Swaps only when both
 * restaurants are in the list (e.g. not under the "Mì" category).
 */
export const HOME_SWAPPED_RESTAURANTS = ['res_01', 'res_04'] as const;

export function swapHomeRestaurants<T extends { restaurant: { id: string } }>(items: readonly T[]): T[] {
  const [a, b] = HOME_SWAPPED_RESTAURANTS.map((id) => items.findIndex((item) => item.restaurant.id === id));
  const next = [...items];
  if (a < 0 || b < 0) return next;
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}
