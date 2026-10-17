import { Injectable } from '@nestjs/common';

/** The time the feed ranks and checks pickup windows against. A provider so tests can fix it. */
@Injectable()
export class AiDataClock {
  now(): Date {
    return new Date();
  }
}
