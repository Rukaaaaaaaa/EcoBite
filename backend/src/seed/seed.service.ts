import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { hash } from 'bcryptjs';
import type { Connection } from 'mongoose';

import { appConfig, type AppConfig } from '../config/app.config.js';
import { Models, toDoc } from '../database/schemas.js';
import {
  type Area,
  type Category,
  DomainError,
  type FoodBag,
  normalizePhone,
  type Order,
  type PickupLocation,
  type Promo,
  type Restaurant,
  type User,
} from '../domain/index.js';
import seedData from './seed-data.json' with { type: 'json' };

/** Exported from the app's `src/data/mock` (same ids, names, prices, demo orders). */
interface SeedData {
  areas: Area[];
  categories: Category[];
  restaurants: Restaurant[];
  foodBags: FoodBag[];
  pickupLocations: PickupLocation[];
  promos: Promo[];
  users: User[];
  orders: Order[];
}

/** Password of the seeded demo account (same as the app's `DEMO_PASSWORD`). */
export const DEMO_PASSWORD = 'EcoBite123';

@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @Inject(appConfig.KEY) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.seedAllowed) return;
    if ((await this.connection.model(Models.Restaurant).estimatedDocumentCount()) > 0) return;
    await this.reset();
  }

  /**
   * Wipes this backend's collections and loads the demo data: ONLY on the
   * in-memory database (tests, offline development). Refused when the backend
   * runs on a real database (MONGODB_URI): that data belongs to the team.
   * `users` is never wiped; the demo account is only added when missing.
   */
  async reset(): Promise<void> {
    if (!this.config.seedAllowed) {
      throw new DomainError(
        'seed_not_allowed',
        'Demo data is only loaded into the in-memory database, never into MONGODB_URI',
        403,
      );
    }
    const data = seedData as unknown as SeedData;
    const model = (name: string) => this.connection.model(name);
    await Promise.all(
      Object.values(Models)
        .filter((name) => name !== Models.User)
        .map((name) => model(name).deleteMany({})),
    );

    const passwordHash = await hash(DEMO_PASSWORD, 10);
    const highestSequence = Math.max(...data.orders.map((o) => Number(o.orderCode.split('-')[2])));

    await Promise.all([
      model(Models.Area).insertMany(data.areas.map(toDoc)),
      model(Models.Category).insertMany(data.categories.map(toDoc)),
      model(Models.Restaurant).insertMany(data.restaurants.map(toDoc)),
      model(Models.FoodBag).insertMany(data.foodBags.map(toDoc)),
      model(Models.PickupLocation).insertMany(data.pickupLocations.map(toDoc)),
      model(Models.Promo).insertMany(data.promos.map(({ code, ...promo }) => ({ _id: code, ...promo }))),
      ...data.users.map(async (u) => {
        const phone = normalizePhone(u.phone);
        const email = u.email.toLowerCase();
        const since = `${u.memberSince}-01T00:00:00.000+07:00`; // Vietnam time, like every timestamp
        // Same id as the seeded orders (`usr_001`), so the demo account owns them.
        await model(Models.User).updateOne(
          { $or: [{ _id: u.id }, { email }, { phone }] },
          {
            $setOnInsert: {
              _id: u.id,
              phone,
              email,
              passwordHash,
              fullName: u.name,
              avatar: null,
              role: 'customer',
              phoneVerified: false,
              emailVerified: true,
              locationPermission: false,
              selectedAreaId: null,
              createdAt: since,
              updatedAt: since,
            },
          },
          { upsert: true },
        );
      }),
      model(Models.Order).insertMany(data.orders.map((o) => ({ ...toDoc(o), holdUntil: null }))),
      model(Models.Counter).create({ _id: 'order', seq: highestSequence }),
    ]);
    this.logger.log(
      `Seeded ${data.restaurants.length} restaurants, ${data.foodBags.length} bags, ${data.orders.length} orders. ` +
        `Demo login: ${data.users[0].email} / ${DEMO_PASSWORD}`,
    );
  }
}
