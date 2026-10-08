import { Global, Logger, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { appConfig, type AppConfig } from '../config/app.config.js';
import {
  AreaSchema,
  CategorySchema,
  CounterSchema,
  FoodBagSchema,
  Models,
  OrderSchema,
  OtpChallengeSchema,
  PaymentSchema,
  PickupLocationSchema,
  PromoSchema,
  RestaurantSchema,
  UserSchema,
} from './schemas.js';

const logger = new Logger('Database');

/** No MONGODB_URI outside production: start a throwaway in-memory MongoDB (data is lost on exit). */
async function resolveUri(config: AppConfig): Promise<string> {
  if (config.mongodbUri) return config.mongodbUri;
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const server = await MongoMemoryServer.create();
  logger.warn('MONGODB_URI is not set: using an in-memory MongoDB. Data is lost when the server stops.');
  return server.getUri('ecobite');
}

const features = MongooseModule.forFeature([
  { name: Models.Area, schema: AreaSchema },
  { name: Models.Category, schema: CategorySchema },
  { name: Models.Restaurant, schema: RestaurantSchema },
  { name: Models.FoodBag, schema: FoodBagSchema },
  { name: Models.PickupLocation, schema: PickupLocationSchema },
  { name: Models.Promo, schema: PromoSchema },
  { name: Models.User, schema: UserSchema },
  { name: Models.OtpChallenge, schema: OtpChallengeSchema },
  { name: Models.Order, schema: OrderSchema },
  { name: Models.Payment, schema: PaymentSchema },
  { name: Models.Counter, schema: CounterSchema },
]);

/** Connection + every model, available to all modules. */
@Global()
@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [appConfig.KEY],
      useFactory: async (config: AppConfig) => ({ uri: await resolveUri(config) }),
    }),
    features,
  ],
  exports: [features],
})
export class DatabaseModule {}
