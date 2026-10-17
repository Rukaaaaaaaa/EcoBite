import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';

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
  isSlotPassed,
  toBusinessMinutes,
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
import { toFoodBag } from './food-bag-format.js';
import { GeocodingService } from '../location/location.module.js';

const escapeRegex = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const scheduledToday = (doc: FoodBagDoc): boolean => {
  const days = doc.dashboard?.repeatDays;
  const weekday =
    (new Date(`${toBusinessDate(new Date())}T12:00:00+07:00`).getUTCDay() + 6) %
    7;
  return !days?.length || days.includes(weekday);
};

const presentRestaurant = (
  doc: RestaurantDoc,
  verified = false,
): Restaurant => {
  const restaurant = toEntity<Restaurant>(doc);
  const valid = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0;
  return {
    ...restaurant,
    locationVerified: doc.locationVerified === true || verified,
    distanceKm: valid(restaurant.distanceKm) ? restaurant.distanceKm : null,
    walkMinutes: valid(restaurant.walkMinutes) ? restaurant.walkMinutes : null,
    rating: valid(restaurant.rating) ? restaurant.rating : 0,
    ratingCount: valid(restaurant.ratingCount) ? restaurant.ratingCount : 0,
  };
};

/** Read side of the catalog. The only write is stock, owned by `OrdersService`. */
@Injectable()
export class CatalogService {
  private readonly retryLocationAt = new Map<string, number>();
  constructor(
    private readonly geocoder: GeocodingService,
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Models.Area) private readonly areas: Model<AreaDoc>,
    @InjectModel(Models.Category)
    private readonly categories: Model<CategoryDoc>,
    @InjectModel(Models.Restaurant)
    private readonly restaurants: Model<RestaurantDoc>,
    @InjectModel(Models.FoodBag) private readonly bags: Model<FoodBagDoc>,
    @InjectModel(Models.PickupLocation)
    private readonly pickupLocations: Model<PickupLocationDoc>,
    @InjectModel(Models.Promo) private readonly promos: Model<PromoDoc>,
    @InjectModel(Models.Order) private readonly orders: Model<OrderDoc>,
  ) {}

  /** Preserve pins saved through the dashboard before locationVerified was introduced. */
  private async presentRestaurants(
    docs: RestaurantDoc[],
  ): Promise<Restaurant[]> {
    const missing = docs.filter(
      (d) =>
        d.location == null &&
        d.address?.length > 10 &&
        (this.retryLocationAt.get(`${d._id}:${d.address}`) ?? 0) <= Date.now(),
    );
    const owners = missing.length
      ? await this.connection
          .collection<{ restaurantId: string }>('merchantaccounts')
          .find(
            { restaurantId: { $in: missing.map((d) => d._id) } },
            { projection: { restaurantId: 1 } },
          )
          .toArray()
      : [];
    const owned = new Set(owners.map((o) => o.restaurantId));
    for (const doc of missing.filter((d) => owned.has(d._id)).slice(0, 3)) {
      this.retryLocationAt.set(
        `${doc._id}:${doc.address}`,
        Date.now() + 300000,
      );
      try {
        let match = (await this.geocoder.search(doc.address))[0];
        const coarse = (kind?: string) =>
          ['city', 'state', 'country', 'county', 'district'].includes(
            kind ?? '',
          );
        if (!match || coarse(match.kind)) {
          const parts = doc.address
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean);
          const street = parts.findIndex((p) => /\d/.test(p));
          if (street >= 0 && parts.length > 4) {
            const simpler = [
              ...new Set([
                ...parts.slice(street, street + 3),
                parts.at(-1)!,
                'Việt Nam',
              ]),
            ].join(', ');
            match = (await this.geocoder.search(simpler))[0];
          }
        }
        if (!match || coarse(match.kind)) continue;
        const result = await this.restaurants.updateOne(
          { _id: doc._id, address: doc.address, location: null },
          {
            $set: {
              location: match.point,
              locationVerified: true,
              locationSource: 'address_lookup',
            },
          },
        );
        if (!result.modifiedCount) continue;
        doc.location = match.point;
        doc.locationVerified = true;
        doc.locationSource = 'address_lookup';
        if (doc.pickupLocationId)
          await this.pickupLocations.updateOne(
            {
              _id: doc.pickupLocationId,
              restaurantId: doc._id,
              location: null,
            },
            { $set: { location: match.point } },
          );
        await this.connection
          .collection<{
            _id: string;
            profile?: { lat: number | null; lng: number | null };
          }>('merchantstate')
          .updateOne(
            {
              _id: doc._id,
              profile: { $exists: true },
              'profile.lat': null,
              'profile.lng': null,
            },
            {
              $set: {
                'profile.lat': match.point.latitude,
                'profile.lng': match.point.longitude,
              },
            },
          );
      } catch {
        /* Leave distance unknown and retry later; never invent a location. */
      }
    }
    const candidates = docs.filter(
      (d) => d.locationVerified === undefined && !/^res_0[1-6]$/.test(d._id),
    );
    const profiles = candidates.length
      ? await this.connection
          .collection<{
            _id: string;
            profile?: { lat?: number; lng?: number };
          }>('merchantstate')
          .find(
            { _id: { $in: candidates.map((d) => d._id) } },
            { projection: { 'profile.lat': 1, 'profile.lng': 1 } },
          )
          .toArray()
      : [];
    const saved = new Map(profiles.map((p) => [p._id, p.profile]));
    return docs.map((d) => {
      const p = saved.get(d._id);
      const confirmed =
        d.locationVerified === undefined &&
        typeof p?.lat === 'number' &&
        typeof p.lng === 'number' &&
        p.lat === d.location?.latitude &&
        p.lng === d.location?.longitude;
      return presentRestaurant(d, confirmed);
    });
  }

  async listAreas(): Promise<Area[]> {
    return (await this.areas.find().sort({ _id: 1 }).lean()).map((d) =>
      toEntity<Area>(d),
    );
  }

  async listCategories(): Promise<Category[]> {
    return (await this.categories.find().lean()).map((d) =>
      toEntity<Category>(d),
    );
  }

  /**
   * Catalog order (`res_01`…). `query` is a plain name filter, like the app's
   * mock; the accent-insensitive multi-field search stays in the app (`utils/search`).
   */
  async listRestaurants(query?: string): Promise<Restaurant[]> {
    const q = query?.trim();
    const filter = q ? { name: { $regex: escapeRegex(q), $options: 'i' } } : {};
    return this.presentRestaurants(
      await this.restaurants.find(filter).sort({ _id: 1 }).lean(),
    );
  }

  async getRestaurant(id: string): Promise<Restaurant | null> {
    const doc = await this.restaurants.findById(id).lean();
    return doc ? (await this.presentRestaurants([doc]))[0] : null;
  }

  /**
   * Bags as stored by the team (`toFoodBag` fills display defaults). A bag whose
   * restaurant does not exist is left out: the app could not show or order it.
   */
  async listFoodBags(restaurantId?: string): Promise<FoodBag[]> {
    const filter = {
      ...(restaurantId ? { restaurantId } : {}),
      merchantStatus: { $nin: ['draft', 'paused'] as const },
    };
    const [docs, restaurantIds] = await Promise.all([
      this.bags.find(filter).sort({ _id: 1 }).lean(),
      this.restaurants.distinct('_id'),
    ]);
    const known = new Set(restaurantIds.map(String));
    return docs
      .filter((d) => known.has(d.restaurantId) && scheduledToday(d))
      .map(toFoodBag);
  }

  async getFoodBag(id: string): Promise<FoodBag | null> {
    const doc = await this.bags.findById(id).lean();
    if (
      !doc ||
      !scheduledToday(doc) ||
      ['draft', 'paused'].includes(doc.merchantStatus ?? '') ||
      !(await this.restaurants.exists({ _id: doc.restaurantId }))
    )
      return null;
    return toFoodBag(doc);
  }

  /** For checkout: the bags as they are (the order's restaurant is checked there). */
  async findFoodBags(ids: string[]): Promise<FoodBag[]> {
    return (
      await this.bags
        .find({
          _id: { $in: ids },
          merchantStatus: { $nin: ['draft', 'paused'] },
        })
        .lean()
    ).map(toFoodBag);
  }

  async getPickupLocation(id: string): Promise<PickupLocation | null> {
    const doc = await this.pickupLocations.findById(id).lean();
    return doc ? toEntity<PickupLocation>(doc) : null;
  }

  async listPromos(): Promise<Promo[]> {
    return (await this.promos.find().lean()).map(({ _id, ...promo }) => ({
      code: _id,
      ...promo,
    }));
  }

  async getPromo(code: string): Promise<Promo | null> {
    const doc = await this.promos.findById(code.trim().toUpperCase()).lean();
    if (!doc) return null;
    const { _id, ...promo } = doc;
    return { code: _id, ...promo };
  }

  /**
   * Today's pickup times of a restaurant, with the places left (capacity minus
   * the restaurant's active orders at that time), without the times the clock
   * has already reached. The app keeps only the ones inside the bags' pickup window.
   */
  async listPickupSlots(
    restaurantId: string,
    now: Date = new Date(),
  ): Promise<PickupSlotOption[]> {
    const date: DateString = toBusinessDate(now);
    const usage = await this.orders.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          restaurantId,
          'pickupSlot.date': date,
          status: { $in: ACTIVE_ORDER_STATUSES },
        },
      },
      { $group: { _id: '$pickupSlot.start', count: { $sum: 1 } } },
    ]);
    const nowMinutes = toBusinessMinutes(now);
    return buildDaySlots(
      date,
      new Map(usage.map((u) => [u._id, u.count])),
    ).filter((slot) => !isSlotPassed(slot, nowMinutes));
  }
}
