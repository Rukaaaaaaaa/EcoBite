import { Controller, Get } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ApiTags } from '@nestjs/swagger';
import type { Connection } from 'mongoose';

import { Public } from './common/auth.js';

/** `GET /api`: what is running, and whether the database is reachable. */
@ApiTags('health')
@Public()
@Controller()
export class AppController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Get()
  index() {
    return {
      name: 'EcoBite API',
      status: 'ok',
      database: this.connection.readyState === 1 ? 'connected' : 'disconnected',
      docs: '/api/docs',
    };
  }
}
