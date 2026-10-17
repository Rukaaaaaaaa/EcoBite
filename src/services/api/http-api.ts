import type {
  Area,
  Category,
  CheckoutResult,
  FoodBag,
  Order,
  PickupLocation,
  PickupQr,
  PickupSlotOption,
  Promo,
  Restaurant,
  User,
} from '@/types';

import { getOrNull, request, seg } from '../http/client';
import { getDistanceOrigin } from '../location/origin-store';
import { restaurantDistance } from '@/utils/geo';
import type { EcoBiteApi } from './types';

/** `GET /me` of the backend. */
interface MeResponse {
  id: string;
  name: string;
  phone: string;
  email: string;
  areaId: string | null;
  memberSince: string;
}

/**
 * `EcoBiteApi` over the backend (`backend/README.md` lists the endpoints).
 * The server owns stock, prices, the lifecycle and expiry; this adapter only
 * translates calls. Steps of the restaurant, the staff scanner and the bank go
 * through the backend's `/dev/*` routes, like the DevMenu did with the mock.
 */
export const httpApi: EcoBiteApi = {
  /** Only the account fields exist on the server; wallet / saved / impact are not stored there. */
  async getCurrentUser(): Promise<User> {
    const me = await request<MeResponse>('GET', '/me');
    return {
      id: me.id,
      name: me.name,
      phone: me.phone,
      email: me.email,
      area: me.areaId ?? '',
      memberSince: me.memberSince,
      walletBalance: 0,
      savedRestaurants: [],
      impact: { bagsSaved: 0, foodKg: 0, co2Kg: 0, moneySaved: 0 },
    };
  },

  listCategories: () => request<Category[]>('GET', '/categories'),
  listAreas: () => request<Area[]>('GET', '/areas'),
  listRestaurants: async (query) =>
    (await request<Restaurant[]>('GET', query?.trim() ? `/restaurants?q=${encodeURIComponent(query.trim())}` : '/restaurants')).map((r) => restaurantDistance(r, getDistanceOrigin())),
  getRestaurant: async (id) => { const r = await getOrNull<Restaurant>(`/restaurants/${seg(id)}`); return r ? restaurantDistance(r, getDistanceOrigin()) : null; },

  listFoodBags: (restaurantId) =>
    request<FoodBag[]>('GET', restaurantId ? `/food-bags?restaurantId=${encodeURIComponent(restaurantId)}` : '/food-bags'),
  getFoodBag: (id) => getOrNull<FoodBag>(`/food-bags/${seg(id)}`),

  getPickupLocation: (id) => getOrNull<PickupLocation>(`/pickup-locations/${seg(id)}`),
  listPickupSlots: (restaurantId) => request<PickupSlotOption[]>('GET', `/restaurants/${seg(restaurantId)}/pickup-slots`),
  listPromos: () => request<Promo[]>('GET', '/promos'),

  /** The orders belong to the signed-in account (from the token); `userId` is not sent. */
  checkout: ({ cart, paymentMethod }) => request<CheckoutResult>('POST', '/checkout', { cart, paymentMethod }),
  listOrders: () => request<Order[]>('GET', '/orders'),
  getOrder: (id) => getOrNull<Order>(`/orders/${seg(id)}`),

  /** The bank's confirmation (dev route): the server marks the order paid and issues the pickup QR. */
  markOrderPaid: (orderId) => request<Order>('POST', `/dev/orders/${seg(orderId)}/mark-paid`),
  /** The server expires orders itself when the hold ends; this forces it now (dev route). */
  expireOrder: (orderId) => request<Order>('POST', `/dev/orders/${seg(orderId)}/expire`),
  cancelOrder: (orderId, reason) => request<Order>('POST', `/orders/${seg(orderId)}/cancel`, { reason }),

  simulateRestaurantProgress: (orderId) => request<Order>('POST', `/dev/orders/${seg(orderId)}/advance`),
  verifyPickupQr: (orderId, token) => request<Order>('POST', `/dev/orders/${seg(orderId)}/staff-scan`, { token }),
  /** "Tôi đã nhận đủ túi": qr_verified -> picked_up. */
  completePickup: (orderId) => request<Order>('POST', `/orders/${seg(orderId)}/confirm-received`),

  getPickupQr: (orderId) => request<PickupQr | null>('GET', `/orders/${seg(orderId)}/pickup-qr`),
};
