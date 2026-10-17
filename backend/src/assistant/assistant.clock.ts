import { Injectable } from '@nestjs/common';

/** The time source of the assistant (which bags are still collectable). A class so tests can replace it with a fixed time. */
@Injectable()
export class AssistantClock {
  now(): Date {
    return new Date();
  }
}
