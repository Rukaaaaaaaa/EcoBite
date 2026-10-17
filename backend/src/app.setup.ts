import { type INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { DomainErrorFilter } from './common/domain-error.filter.js';

/** Everything an app instance needs, shared by `main.ts` and the e2e tests. */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  // JSON bodies up to 400 kB: a saved AI chat history (D-37) may be up to 300 kB; Express' default is 100 kB
  (app as NestExpressApplication).useBodyParser('json', { limit: '400kb' });
  app.enableCors();
  // `whitelist` drops fields the DTOs don't declare (the app sends whole Cart objects).
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new DomainErrorFilter());
  app.enableShutdownHooks();
  return app;
}
