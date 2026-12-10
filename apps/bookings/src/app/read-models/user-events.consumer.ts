import { eraseReviewsOf } from '../reviews/reviews.repository';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { DataSource } from 'typeorm';
import {
  UserDeletionRequestedV1,
  UserEmailVerifiedV1,
  UserProfileUpdatedV1,
  UserRegisteredV1,
  UserSuspendedV1,
  UserUnsuspendedV1,
  UserVerifiedV1,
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
import { lockBookingsToCancel } from '../bookings/bookings.repository';
import { hasActiveRentals } from '../handoff/handoff.repository';
import { removePhotosOf } from '../photos/photos.repository';
import { blankClaimTextsOf } from '../claims/claims.repository';
import { ChatPublisher, ChatPushes } from '../messaging/chat-publisher';
import {
  eraseMessagesOf,
  lockOpenOffers,
} from '../messaging/messaging.repository';
import { withdrawOffers } from '../messaging/offer-withdrawals';
import {
  UserIdPayload,
  UserNamePayload,
  UserSuspendedPayload,
} from './event-payloads';
import {
  lockUserBookings,
  markUserDeleted,
  saveIdVerified,
  saveSuspension,
  saveUserName,
  saveUserVerified,
} from './users.repository';

/** Also the consumer name in `processed_events`. */
export const USER_EVENTS_QUEUE = 'bookings.user-events';

/**
 * Identity's user events → Bookings' names and verified emails, and GDPR
 * erasure: a deleted account's open bookings are cancelled and open offers
 * withdrawn, on both sides, and the text of its messages removed. Finished
 * bookings and conversations stay, without the name (ADR-0015, ADR-0017).
 */
@Injectable()
export class UserEventsConsumer implements OnApplicationBootstrap {
  private readonly logger = new Logger('UserEvents');

  constructor(
    @Inject(DATA_SOURCE) private readonly dataSource: DataSource,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly chat: ChatPublisher,
  ) {}

  /** The EventBus closes the subscription on shutdown, before the DataSource goes. */
  async onApplicationBootstrap(): Promise<void> {
    await this.bus.subscribe({
      queue: USER_EVENTS_QUEUE,
      routingKeys: [
        UserRegisteredV1.routingKey,
        UserProfileUpdatedV1.routingKey,
        UserEmailVerifiedV1.routingKey,
        UserDeletionRequestedV1.routingKey,
        UserVerifiedV1.routingKey,
        UserSuspendedV1.routingKey,
        UserUnsuspendedV1.routingKey,
      ],
      handler: (envelope, { routingKey }) => this.handle(envelope, routingKey),
    });
  }

  /** Runs each event at most once; a thrown error means retry, then DLQ. */
  async handle(envelope: EventEnvelope, routingKey: string): Promise<void> {
    switch (routingKey) {
      case UserRegisteredV1.routingKey:
      case UserProfileUpdatedV1.routingKey: {
        const { userId, displayName, photo } = parsePayload(
          envelope,
          UserNamePayload,
        );
        await handleOnce(this.dataSource, USER_EVENTS_QUEUE, envelope, (tx) =>
          saveUserName(tx, userId, displayName, envelope.occurredAt, photo),
        );
        return;
      }
      case UserEmailVerifiedV1.routingKey: {
        const { userId } = parsePayload(envelope, UserIdPayload);
        await handleOnce(this.dataSource, USER_EVENTS_QUEUE, envelope, (tx) =>
          saveUserVerified(tx, userId, envelope.occurredAt),
        );
        return;
      }
      case UserVerifiedV1.routingKey: {
        const { userId } = parsePayload(envelope, UserIdPayload);
        await handleOnce(this.dataSource, USER_EVENTS_QUEUE, envelope, (tx) =>
          saveIdVerified(tx, userId, envelope.occurredAt),
        );
        return;
      }
      case UserUnsuspendedV1.routingKey: {
        const { userId } = parsePayload(envelope, UserIdPayload);
        await handleOnce(this.dataSource, USER_EVENTS_QUEUE, envelope, (tx) =>
          saveSuspension(tx, userId, false, null, envelope.occurredAt),
        );
        return;
      }
      case UserSuspendedV1.routingKey: {
        // ADR-0031 (A8): what hasn't started is cancelled on both sides
        // (the money follows the erasure rules), open offers withdrawn;
        // rentals under way finish normally. A re-announced suspension
        // (republish) finds nothing left to cancel.
        const { userId, until } = parsePayload(envelope, UserSuspendedPayload);
        let cancelled = 0;
        const pushes = new ChatPushes();
        const ran = await handleOnce(
          this.dataSource,
          USER_EVENTS_QUEUE,
          envelope,
          async (tx) => {
            await lockUserBookings(tx, userId);
            await saveSuspension(tx, userId, true, until, envelope.occurredAt);
            const offers = await lockOpenOffers(tx, { userId });
            const ids = await lockBookingsToCancel(tx, { userId });
            await cancelBookings(
              tx,
              ids,
              'ACCOUNT_SUSPENDED',
              envelope,
              pushes,
              userId,
            );
            cancelled = ids.length;
            await withdrawOffers(
              tx,
              offers,
              'ACCOUNT_SUSPENDED',
              { causedBy: envelope },
              pushes,
            );
          },
        );
        if (ran) {
          await this.chat.flush(pushes);
          this.logger.log(
            `Suspended account: ${cancelled} booking(s) cancelled (eventId=${envelope.eventId})`,
          );
        }
        return;
      }
      case UserDeletionRequestedV1.routingKey: {
        const { userId } = parsePayload(envelope, UserIdPayload);
        let cancelled = 0;
        let itemsOut = false;
        const pushes = new ChatPushes();
        const ran = await handleOnce(
          this.dataSource,
          USER_EVENTS_QUEUE,
          envelope,
          async (tx) => {
            // Waits for the user's requests in flight, then stops new ones.
            await lockUserBookings(tx, userId);
            await markUserDeleted(tx, userId);
            // Offers before bookings, like booking an offer (which locks
            // the offer, then declines overlapping requests): the other
            // order deadlocks when the lender is erased meanwhile.
            const offers = await lockOpenOffers(tx, { userId });
            const ids = await lockBookingsToCancel(tx, { userId });
            await cancelBookings(
              tx,
              ids,
              'ACCOUNT_DELETED',
              envelope,
              pushes,
              userId,
            );
            cancelled = ids.length;
            await withdrawOffers(
              tx,
              offers,
              'ACCOUNT_DELETED',
              { causedBy: envelope },
              pushes,
            );
            await eraseMessagesOf(tx, userId);
            // Reviews about them go; those they wrote stay as "Former
            // member" (ADR-0030, R6).
            await eraseReviewsOf(tx, userId);
            // The gateway refuses erasure while an item is out, but a scan
            // in the same second can slip through: a person sorts it out.
            itemsOut = await hasActiveRentals(tx, userId);
            // Their condition photos go (ADR-0027); the sweeper deletes the files.
            await removePhotosOf(tx, userId);
            // Their claim texts go; amounts stay as financial records (ADR-0028).
            await blankClaimTextsOf(tx, userId);
          },
        );
        if (ran) {
          await this.chat.flush(pushes);
          this.logger.log(
            `Erased account data: ${cancelled} booking(s) cancelled (eventId=${envelope.eventId})`,
          );
          if (itemsOut) {
            this.logger.error(
              `Erased account still has an item out on a booking; needs a person (eventId=${envelope.eventId})`,
            );
          }
        }
        return;
      }
      default:
        throw new InvalidEventError(routingKey, ['routingKey']);
    }
  }
}
