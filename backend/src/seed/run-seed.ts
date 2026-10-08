/**
 * `npm run seed`: resets the database at MONGODB_URI to the demo data.
 * Refuses to run in production.
 */
import '../env.js';

import { NestFactory } from '@nestjs/core';

import { AppModule } from '../app.module.js';
import { SeedService } from './seed.service.js';

if (process.env.NODE_ENV === 'production') throw new Error('Refusing to reset a production database');
if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI (the in-memory database is reset on every start anyway)');
// This script seeds explicitly; the on-startup "seed if empty" would only do it twice.
process.env.SEED_IF_EMPTY = 'false';

const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'error', 'warn'] });
await app.get(SeedService).reset();
await app.close();
