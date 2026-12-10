import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { DataSource } from 'typeorm';
import {
  ReviewCreatedV1,
  ReviewRemovedV1,
  type EventEnvelope,
} from '@borrowbox/contracts';
import type { EventBus } from '@borrowbox/messaging';
import { handleOnce } from '@borrowbox/outbox';
import {
  DATA_SOURCE,
  EVENT_BUS,
  InvalidEventError,
  parsePayload,
} from '@borrowbox/service-kit';
import { saveLenderRating } from './lenders.repository';
import { ReviewStarsPayload } from './user-event-payloads';

/** Also the consumer name in `processed_events`. */
export const REVIEW_EVENTS_QUEUE = 'catalog.review-events';

/**
 * Bookings' review events → the stars on lender cards (ADR-0030). Each
 * event carries the reviewed person's whole summary; the newest wins.
 * Display only: search never ranks by them (R8).
 */
@Injectable()
export class ReviewEventsConsumer implements OnApplicationBootstrap {
  constructor(
    @Inject(DATA_SOURCE) private readonly dataSource: DataSource,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.bus.subscribe({
      queue: REVIEW_EVENTS_QUEUE,
      routingKeys: [ReviewCreatedV1.routingKey, ReviewRemovedV1.routingKey],
      handler: (envelope, { routingKey }) => this.handle(envelope, routingKey),
    });
  }

  async handle(envelope: EventEnvelope, routingKey: string): Promise<void> {
    if (
      routingKey !== ReviewCreatedV1.routingKey &&
      routingKey !== ReviewRemovedV1.routingKey
    ) {
      throw new InvalidEventError(routingKey, ['routingKey']);
    }
    const { subjectId, subject } = parsePayload(envelope, ReviewStarsPayload);
    await handleOnce(this.dataSource, REVIEW_EVENTS_QUEUE, envelope, (tx) =>
      saveLenderRating(tx, subjectId, subject, envelope.occurredAt),
    );
  }
}
