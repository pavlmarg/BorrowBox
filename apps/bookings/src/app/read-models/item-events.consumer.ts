import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { DataSource } from 'typeorm';
import {
  ItemCreatedV1,
  ItemDeletedV1,
  ItemRemovedV1,
  ItemUpdatedV1,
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
import { cancelBookings } from '../bookings/booking-transitions';
import {
  lockItemBookings,
  lockBookingsToCancel,
} from '../bookings/bookings.repository';
import { ChatPublisher, ChatPushes } from '../messaging/chat-publisher';
import { lockOpenOffers } from '../messaging/messaging.repository';
import { withdrawOffers } from '../messaging/offer-withdrawals';
import { ItemDeletedPayload, parseItemSnapshot } from './event-payloads';
import {
  markItemDeleted,
  markItemRemoved,
  saveItemSnapshot,
} from './items.repository';

/** Also the consumer name in `processed_events`. */
export const ITEM_EVENTS_QUEUE = 'bookings.item-events';

/**
 * Catalog's item events → Bookings' item read model. A deleted item's open
 * bookings are cancelled and open offers withdrawn; pausing only stops new
 * requests and conversations (ADR-0015, ADR-0018).
 */
@Injectable()
export class ItemEventsConsumer implements OnApplicationBootstrap {
  constructor(
    @Inject(DATA_SOURCE) private readonly dataSource: DataSource,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly chat: ChatPublisher,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.bus.subscribe({
      queue: ITEM_EVENTS_QUEUE,
      routingKeys: [
        ItemCreatedV1.routingKey,
        ItemUpdatedV1.routingKey,
        ItemDeletedV1.routingKey,
        ItemRemovedV1.routingKey,
      ],
      handler: (envelope, { routingKey }) => this.handle(envelope, routingKey),
    });
  }

  /** Runs each event at most once; a thrown error means retry, then DLQ. */
  async handle(envelope: EventEnvelope, routingKey: string): Promise<void> {
    switch (routingKey) {
      case ItemCreatedV1.routingKey:
      case ItemUpdatedV1.routingKey: {
        const item = parseItemSnapshot(envelope);
        await handleOnce(this.dataSource, ITEM_EVENTS_QUEUE, envelope, (tx) =>
          saveItemSnapshot(tx, item, envelope.occurredAt),
        );
        return;
      }
      case ItemRemovedV1.routingKey: {
        // An admin took the listing down (ADR-0031): like a deletion for
        // what's open (a full refund), but the item may come back later
        // (`item.updated`, as PAUSED), so it isn't marked deleted.
        const { itemId } = parsePayload(envelope, ItemDeletedPayload);
        const pushes = new ChatPushes();
        const ran = await handleOnce(
          this.dataSource,
          ITEM_EVENTS_QUEUE,
          envelope,
          async (tx) => {
            await lockItemBookings(tx, itemId);
            await markItemRemoved(tx, itemId, envelope.occurredAt);
            const offers = await lockOpenOffers(tx, { itemId });
            const ids = await lockBookingsToCancel(tx, { itemId });
            await cancelBookings(tx, ids, 'ITEM_REMOVED', envelope, pushes);
            await withdrawOffers(
              tx,
              offers,
              'ITEM_REMOVED',
              { causedBy: envelope },
              pushes,
            );
          },
        );
        if (ran) await this.chat.flush(pushes);
        return;
      }
      case ItemDeletedV1.routingKey: {
        const { itemId, lenderId } = parsePayload(envelope, ItemDeletedPayload);
        const pushes = new ChatPushes();
        const ran = await handleOnce(
          this.dataSource,
          ITEM_EVENTS_QUEUE,
          envelope,
          async (tx) => {
            // Lock order shared with accepts and offer bookings (item lock,
            // then offers, then bookings), so they wait for each other
            // instead of deadlocking.
            await lockItemBookings(tx, itemId);
            // Waits for requests in flight (they hold the item row).
            await markItemDeleted(tx, itemId, lenderId, envelope.occurredAt);
            const offers = await lockOpenOffers(tx, { itemId });
            const ids = await lockBookingsToCancel(tx, { itemId });
            await cancelBookings(tx, ids, 'ITEM_DELETED', envelope, pushes);
            await withdrawOffers(
              tx,
              offers,
              'ITEM_DELETED',
              { causedBy: envelope },
              pushes,
            );
          },
        );
        if (ran) await this.chat.flush(pushes);
        return;
      }
      default:
        throw new InvalidEventError(routingKey, ['routingKey']);
    }
  }
}
