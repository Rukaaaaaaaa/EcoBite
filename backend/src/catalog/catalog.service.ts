import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import {
  type AreaDoc,
  type CategoryDoc,
  type FoodBagDoc,
  Models,
  type OrderDoc,
  type PickupLocationDoc,
  type PromoDoc,
  type RestaurantDoc,
  toEntity,
} from '../database/schemas.js';
import {
  ACTIVE_ORDER_STATUSES,
  buildDaySlots,
  type Area,
  type Category,
  type DateString,
  type FoodBag,
  type PickupLocation,
  type PickupSlotOption,
  type Promo,
  type Restaurant,
  toBusinessDate,
} from '../domain/index.js';

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Read side of the catalog. The only write is stock, owned by `OrdersService`. */
@Injectable()
export class CatalogService {
  constructor(
    @InjectModel(Models.Area) private readonly areas: Model<AreaDoc>,
    @InjectModel(Models.Category) private readonly categories: Model<CategoryDoc>,
    @InjectModel(Models.Restaurant) private readonly restaurants: Model<RestaurantDoc>,
    @InjectModel(Models.FoodBag) private readonly bags: Model<FoodBagDoc>,
    @InjectModel(Models.PickupLocation) private readonly pickupLocations: Model<PickupLocationDoc>,
    @InjectModel(Models.Promo) private readonly promos: Model<PromoDoc>,
    @InjectModel(Models.Order) private readonly orders: Model<OrderDoc>,
  ) {}

  async listAreas(): Promise<Area[]> {
    return (await this.areas.find().sort({ _id: 1 }).lean()).map((d) => toEntity<Area>(d));
  }

  async listCategories(): Promise<Category[]> {
    return (await this.categories.find().lean()).map((d) => toEntity<Category>(d));
  }

  /**
   * Catalog order (`res_01`…). `query` is a plain name filter, like the app's
   * mock; the accent-insensitive multi-field search stays in the app (`utils/search`).
   */
  async listRestaurants(query?: string): Promise<Restaurant[]> {
    const q = query?.trim();
    const filter = q ? { name: { $regex: escapeRegex(q), $options: 'i' } } : {};
    return (await this.restaurants.find(filter).sort({ _id: 1 }).lean()).map((d) => toEntity<Restaurant>(d));
  }

  async getRestaurant(id: string): Promise<Restaurant | null> {
    const doc = await this.restaurants.findById(id).lean();
    return doc ? toEntity<Restaurant>(doc) : null;
  }

  async listFoodBags(restaurantId?: string): Promise<FoodBag[]> {
    const filter = restaurantId ? { restaurantId } : {};
    return (await this.bags.find(filter).sort({ _id: 1 }).lean()).map((d) => toEntity<FoodBag>(d));
  }

  async getFoodBag(id: string): Promise<FoodBag | null> {
    const doc = await this.bags.findById(id).lean();
    return doc ? toEntity<FoodBag>(doc) : null;
  }

  async findFoodBags(ids: string[]): Promise<FoodBag[]> {
    return (await this.bags.find({ _id: { $in: ids } }).lean()).map((d) => toEntity<FoodBag>(d));
  }

  async getPickupLocation(id: string): Promise<PickupLocation | null> {
    const doc = await this.pickupLocations.findById(id).lean();
    return doc ? toEntity<PickupLocation>(doc) : null;
  }

  async listPromos(): Promise<Promo[]> {
    return (await this.promos.find().lean()).map(({ _id, ...promo }) => ({ code: _id, ...promo }));
  }

  async getPromo(code: string): Promise<Promo | null> {
    const doc = await this.promos.findById(code.trim().toUpperCase()).lean();
    if (!doc) return null;
    const { _id, ...promo } = doc;
    return { code: _id, ...promo };
  }

  /**
   * Today's pickup times of a restaurant, with the places left (capacity minus
   * the restaurant's active orders at that time). The app keeps only the ones
   * inside the bags' pickup window.
   */
  async listPickupSlots(restaurantId: string, date: DateString = toBusinessDate(new Date())): Promise<PickupSlotOption[]> {
    const usage = await this.orders.aggregate<{ _id: string; count: number }>([
      { $match: { restaurantId, 'pickupSlot.date': date, status: { $in: ACTIVE_ORDER_STATUSES } } },
      { $group: { _id: '$pickupSlot.start', count: { $sum: 1 } } },
    ]);
    return buildDaySlots(date, new Map(usage.map((u) => [u._id, u.count])));
  }
}
