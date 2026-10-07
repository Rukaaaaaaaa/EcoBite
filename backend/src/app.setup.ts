import { type INestApplication, ValidationPipe } from '@nestjs/common';

import { DomainErrorFilter } from './common/domain-error.filter.js';

/** Everything an app instance needs, shared by `main.ts` and the e2e tests. */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  app.enableCors();
  // `whitelist` drops fields the DTOs don't declare (the app sends whole Cart objects).
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new DomainErrorFilter());
  app.enableShutdownHooks();
  return app;
}
