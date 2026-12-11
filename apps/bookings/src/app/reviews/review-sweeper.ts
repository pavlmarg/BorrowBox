import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { createEnvelope, ReviewInvitedV1 } from '@borrowbox/contracts';
import { addToOutbox } from '@borrowbox/outbox';
import { DATA_SOURCE } from '@borrowbox/service-kit';
import { findBooking } from '../bookings/bookings.repository';
import { publishBookingReviews } from './review-window';
import {
  claimClosedWindows,
  claimDueReminders,
  findReviewWindow,
  reviewsOfBooking,
} from './reviews.repository';

/**
 * The review windows' timeline (ADR-0030), run by the 10-minute sweep job:
 * a week in, those who haven't reviewed are reminded once (round 2); at
 * 14 days the window closes and any hidden review goes public. Each window
 * is claimed in the same transaction as its effect, so two sweeps never
 * do it twice.
 */
@Injectable()
export class ReviewSweeper {
  private readonly logger = new Logger('ReviewSweeper');

  constructor(@Inject(DATA_SOURCE) private readonly dataSource: DataSource) {}

  async sweep(now = new Date()): Promise<{ reminded: number; closed: number }> {
    const reminded = await this.dataSource.transaction(async (tx) => {
      const ids = await claimDueReminders(tx, now);
      for (const id of ids) {
        const booking = await findBooking(tx, id);
        const window = await findReviewWindow(tx, id);
        if (!booking || !window) continue;
        const wrote = new Set(
          (await reviewsOfBooking(tx, id)).map((r) => r.author_id),
        );
        const ask = [booking.renter_id, booking.lender_id].filter(
          (u) => !wrote.has(u),
        );
        if (ask.length === 0) continue;
        await addToOutbox(
          tx,
          createEnvelope(ReviewInvitedV1, {
            bookingId: id,
            itemTitle: booking.item_title,
            renterId: booking.renter_id,
            lenderId: booking.lender_id,
            askUserIds: ask,
            reviewUntil: window.closes_at.toISOString(),
            round: 2,
          }),
        );
      }
      return ids.length;
    });
    const closed = await this.dataSource.transaction(async (tx) => {
      const ids = await claimClosedWindows(tx, now);
      for (const id of ids) await publishBookingReviews(tx, id, now, null);
      return ids.length;
    });
    if (reminded + closed > 0) {
      this.logger.log(`Review windows: ${reminded} reminded, ${closed} closed`);
    }
    return { reminded, closed };
  }
}
