import { api } from '../api';
import { getDistanceOrigin } from '../location/origin-store';
import { buildRestaurantListings } from '../../utils/restaurant-listing';
import { nearbyListings, NEARBY_RADIUS_KM } from '../../utils/nearby';
import { formatDistance, formatMoney } from '../../utils/format';
import { understandAiQuery } from './query-understanding';
import type { AiService } from './types';

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();

/** Live recommendations use current catalog/GPS data; never the fixed mock suggestion catalog. */
export const liveAiService: AiService = {
  kind: 'backend',
  async sendMessage({ text }) {
    const reply = (message: string, suggestions: Awaited<ReturnType<AiService['sendMessage']>>['suggestions'] = []) => ({ id: `ai_${Date.now()}_${Math.random().toString(36).slice(2)}`, role: 'assistant' as const, text: message, createdAt: new Date().toISOString(), suggestions });
    if (!getDistanceOrigin()) return reply('Mình chưa xác định được vị trí của bạn. Cho phép GPS hoặc lưu địa chỉ trong tài khoản để tìm món gần đây.');
    const [restaurants, bags, categories] = await Promise.all([api.listRestaurants(), api.listFoodBags(), api.listCategories()]);
    const { intents, constraints } = understandAiQuery(text);
    const groups: Partial<Record<typeof intents[number], string[]>> = {
      RICE: ['com', 'rice'], NOODLES: ['mi', 'bun', 'pho', 'noodle'], SALAD: ['salad'],
      SWEET: ['ngot', 'banh', 'dessert', 'sweet'], DESSERT: ['ngot', 'banh', 'dessert', 'sweet'],
      DRINK: ['nuoc', 'do uong', 'drink', 'tra', 'ca phe'], VEGETARIAN: ['chay', 'vegan', 'vegetarian'],
    };
    const terms = intents.flatMap((intent) => groups[intent] ?? []);
    const picks = nearbyListings(buildRestaurantListings(restaurants, bags, categories)).flatMap((listing) => listing.bags.filter((bag) => {
      if (bag.left <= 0 || (constraints.maxPrice !== undefined && bag.price > constraints.maxPrice)) return false;
      const description = normalize(`${bag.name} ${bag.summary} ${listing.categoryName}`);
      if (terms.length && !terms.some((term) => description.includes(term))) return false;
      return !intents.includes('SPICY') || bag.allergens?.spicy === true;
    }).map((bag) => ({ bag, restaurant: listing.restaurant }))).slice(0, 3);
    if (!picks.length) return reply(`Chưa có món phù hợp đang bán trong ${NEARBY_RADIUS_KM} km tại nhà hàng có vị trí đã xác nhận. Mình không dùng vị trí hoặc món mẫu để gợi ý.`);
    const source = getDistanceOrigin()?.source === 'gps' ? 'GPS hiện tại' : 'vị trí đã lưu trong tài khoản (ước tính)';
    return reply(`Các túi đang bán trong ${NEARBY_RADIUS_KM} km, gần nhất trước, tính theo đường thẳng từ ${source}:`, picks.map(({ bag, restaurant }) => ({ id: `bag_${bag.id}`, label: `${bag.name} · ${formatMoney(bag.price)} · ${formatDistance(restaurant.distanceKm)}`, target: { type: 'food-bag' as const, id: bag.id }, reasons: [`${restaurant.name} · ${formatDistance(restaurant.distanceKm)}`, `Còn ${bag.left} suất`, `Nhận ${bag.pickupWindow.label}`] })));
  },
  async listConversations() { return []; },
};
