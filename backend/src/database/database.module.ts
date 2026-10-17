import { Global, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { appConfig, type AppConfig } from '../config/app.config.js';
import {
  AccountStateSchema,
  AreaSchema,
  BankTransactionSchema,
  CategorySchema,
  CounterSchema,
  EmailVerificationSchema,
  OtpChallengeSchema,
  FoodBagSchema,
  Models,
  OrderSchema,
  PaymentSchema,
  PickupLocationSchema,
  PromoSchema,
  RestaurantSchema,
  UserSchema,
} from './schemas.js';

const logger = new Logger('Database');

/** The throwaway server, when one was started (stopped with the app). */
let memoryServer: { stop(options: { doCleanup: boolean; force: boolean }): Promise<boolean> } | null = null;

/** No MONGODB_URI outside production: start a throwaway in-memory MongoDB (data is lost on exit). */
async function resolveUri(config: AppConfig): Promise<string> {
  if (config.mongodbUri) return config.mongodbUri;
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const server = await MongoMemoryServer.create();
  memoryServer = server;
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
  { name: Models.EmailVerification, schema: EmailVerificationSchema },
  { name: Models.OtpChallenge, schema: OtpChallengeSchema },
  { name: Models.Order, schema: OrderSchema },
  { name: Models.Payment, schema: PaymentSchema },
  { name: Models.BankTransaction, schema: BankTransactionSchema },
  { name: Models.AccountState, schema: AccountStateSchema },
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
export class DatabaseModule implements OnApplicationShutdown {
  /** Stops the in-memory MongoDB and deletes its ~200 MB data folder (otherwise left in the temp directory). */
  async onApplicationShutdown(): Promise<void> {
    const server = memoryServer;
    memoryServer = null;
    await server?.stop({ doCleanup: true, force: true });
  }
}
