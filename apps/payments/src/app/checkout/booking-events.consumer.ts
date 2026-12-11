import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import type { DataSource } from 'typeorm';
import {
  BookingAcceptedV1,
  BookingCancelledV1,
  BookingCompletedV1,
  BookingDisputedV1,
  BookingExpiredV1,
  BookingPaidV1,
  ITEM_TITLE_MAX_LENGTH,
  type BookingSnapshotV1,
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
import {
  findBooking,
  saveBooking,
  type BookingPaymentState,
  type PaymentBookingRow,
} from './bookings.repository';
import { causeOf, planCancellation, planSettlement } from './money-movements';
import { lockPaymentByBooking, updatePayment } from './payments.repository';

/** Also the consumer name in `processed_events`. */
export const BOOKING_EVENTS_QUEUE = 'payments.booking-events';

/** The booking as `booking.*.v1` carries it: only what Payments keeps. */
class BookingPayload implements BookingSnapshotV1 {
  @IsUUID() bookingId!: string;
  @IsUUID() itemId!: string;
  @IsString() @MaxLength(ITEM_TITLE_MAX_LENGTH) itemTitle!: string;
  @IsUUID() lenderId!: string;
  @IsUUID() renterId!: string;
  @IsISO8601({ strict: true }) start!: string;
  @IsISO8601({ strict: true }) end!: string;
  @IsInt() @Min(0) rentCents!: number;
  @IsInt() @Min(0) depositCents!: number;
  @IsOptional() @IsInt() @Min(0) feeCents?: number;
  @IsOptional() @IsInt() @Min(0) lenderFeeCents?: number;
  @IsOptional() @IsISO8601({ strict: true }) payBy?: string;
  // booking.expired / .cancelled
  @IsOptional() @IsString() @MaxLength(40) reason?: string;
  @IsOptional() @IsUUID() erasedUserId?: string;
  // An admin suspended this account (ADR-0031, A8)
  @IsOptional() @IsUUID() suspendedUserId?: string;
  // booking.completed after a damage claim (ADR-0028)
  @IsOptional() @IsInt() @Min(0) damageAwardCents?: number;
}

const STATE_BY_ROUTING_KEY: Record<string, BookingPaymentState> = {
  [BookingAcceptedV1.routingKey]: 'AWAITING_PAYMENT',
  [BookingPaidV1.routingKey]: 'PAID',
  [BookingExpiredV1.routingKey]: 'CLOSED',
  [BookingCancelledV1.routingKey]: 'CLOSED',
  [BookingDisputedV1.routingKey]: 'DISPUTED',
  [BookingCompletedV1.routingKey]: 'COMPLETED',
};

/**
 * Bookings' events (ADR-0019, ADR-0021): which bookings wait for payment,
 * are paid, disputed, completed or closed. Money is planned in the same
 * transaction, only when the booking's state really moves:
 * - closed unpaid: its PaymentIntent is cancelled at Stripe (by the
 *   worker), so the renter can't pay a booking that no longer exists;
 * - closed after the payment succeeded: its refund (and any share for the
 *   lender) by the refund rules;
 * - completed: the lender's transfer and the deposit's refund, with any
 *   damage award moved from the refund to the transfer (ADR-0028);
 * - disputed: nothing until the dispute is resolved (the admin area).
 * Database only: Stripe is called by the worker.
 */
@Injectable()
export class BookingEventsConsumer implements OnApplicationBootstrap {
  constructor(
    @Inject(DATA_SOURCE) private readonly dataSource: DataSource,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.bus.subscribe({
      queue: BOOKING_EVENTS_QUEUE,
      routingKeys: Object.keys(STATE_BY_ROUTING_KEY),
      handler: (envelope, { routingKey }) => this.handle(envelope, routingKey),
    });
  }

  /** Runs each event at most once; a thrown error means retry, then DLQ. */
  async handle(envelope: EventEnvelope, routingKey: string): Promise<void> {
    const state = STATE_BY_ROUTING_KEY[routingKey];
    if (!state) throw new InvalidEventError(routingKey, ['routingKey']);
    const booking = parsePayload(envelope, BookingPayload);
    await handleOnce(
      this.dataSource,
      BOOKING_EVENTS_QUEUE,
      envelope,
      async (tx) => {
        const close =
          state === 'CLOSED'
            ? {
                occurredAt: envelope.occurredAt,
                reason: booking.reason ?? 'UNKNOWN',
                // Whose account closing caused it: erased, or suspended
                // (A8: the same money rules as an erasure).
                ...(booking.erasedUserId || booking.suspendedUserId
                  ? {
                      erasedUserId: (booking.erasedUserId ??
                        booking.suspendedUserId) as string,
                    }
                  : {}),
              }
            : null;
        const moved = await saveBooking(tx, booking, state, close);
        if (!moved || (state !== 'CLOSED' && state !== 'COMPLETED')) return;
        const payment = await lockPaymentByBooking(tx, booking.bookingId);
        if (!payment) return;
        const saved = (await findBooking(
          tx,
          booking.bookingId,
        )) as PaymentBookingRow;
        if (state === 'COMPLETED') {
          if (payment.status === 'SUCCEEDED') {
            await planSettlement(
              tx,
              payment,
              saved,
              booking.damageAwardCents ?? 0,
            );
          }
          return;
        }
        if (payment.status === 'SUCCEEDED') {
          await planCancellation(tx, payment, saved, causeOf(saved));
        } else if (
          payment.status === 'REQUIRES_PAYMENT' ||
          payment.status === 'PROCESSING'
        ) {
          await updatePayment(tx, payment.id, {
            status: 'CANCELLED',
            cancelPending: true,
          });
        }
      },
    );
  }
}
