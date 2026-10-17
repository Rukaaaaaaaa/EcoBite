import type { FoodBag, Order, Restaurant, RestaurantListing } from '../../types';

export interface PersonalizedBag {
  bag: FoodBag;
  restaurant: Restaurant;
  reason: string;
  personalized: boolean;
}

/** Explainable preference ranking from this customer's favorites and successful orders. */
export function personalizeBags(listings: readonly RestaurantListing[], favorites: ReadonlySet<string>, orders: readonly Order[]): PersonalizedBag[] {
  const bagOrders = new Map<string, number>();
  const restaurantOrders = new Map<string, number>();
  const categoryOrders = new Map<string, number>();
  const preferredCategories = new Set<string>();
  const categories = new Map(listings.map(({ restaurant }) => [restaurant.id, restaurant.categoryId]));
  for (const { restaurant } of listings) {
    if (favorites.has(`restaurant:${restaurant.id}`)) preferredCategories.add(restaurant.categoryId);
  }
  for (const order of orders) {
    if (!['paid', 'preparing', 'ready', 'qr_verified', 'picked_up'].includes(order.status)) continue;
    restaurantOrders.set(order.restaurantId, (restaurantOrders.get(order.restaurantId) ?? 0) + 1);
    const category = categories.get(order.restaurantId);
    if (category) categoryOrders.set(category, (categoryOrders.get(category) ?? 0) + 1);
    // Count repeat purchases, rather than letting one large order dominate.
    for (const id of new Set(order.items.map((item) => item.foodBagId))) bagOrders.set(id, (bagOrders.get(id) ?? 0) + 1);
  }
  return listings.flatMap(({ restaurant, bags }) => bags.filter((bag) => bag.left > 0).map((bag) => {
    const repeats = bagOrders.get(bag.id) ?? 0;
    const liked = favorites.has(`restaurant:${restaurant.id}`);
    const visits = restaurantOrders.get(restaurant.id) ?? 0;
    const category = categoryOrders.get(restaurant.categoryId) ?? 0;
    const similar = preferredCategories.has(restaurant.categoryId);
    const score = repeats * 12 + (liked ? 20 : 0) + visits * 4 + category * 2 + (similar ? 5 : 0);
    const reason = repeats > 1 ? 'Bạn thường đặt' : repeats ? 'Bạn đã từng đặt' : liked ? 'Quán bạn yêu thích' : visits ? 'Từ quán bạn từng đặt' : category || similar ? 'Hợp sở thích' : 'Khám phá món mới';
    return { bag, restaurant, reason, personalized: score > 0, score };
  })).sort((a, b) => b.score - a.score || (b.restaurant.rating ?? 0) - (a.restaurant.rating ?? 0) || a.bag.id.localeCompare(b.bag.id))
    .map(({ score: _score, ...item }) => item);
}
