import type { EntityManager } from 'typeorm';
import {
  createEnvelope,
  ReviewCreatedV1,
  ReviewInvitedV1,
  reviewReminderAt,
  reviewUntil,
  type CreateEnvelopeOptions,
  type EventEnvelope,
} from '@borrowbox/contracts';
import { addToOutbox } from '@borrowbox/outbox';
import {
  findReview,
  insertReviewWindow,
  publishReviewsOf,
  ratingSummary,
} from './reviews.repository';

type Cause = { correlationId: string } | { causedBy: EventEnvelope } | null;

/**
 * A booking completed (ADR-0030): its two people may review each other for
 * 14 days, and are asked to now (`review.invited`, round 1). Called by
 * `moveBooking` in the completing transaction; a second call does nothing.
 */
export async function openReviewWindow(
  tx: EntityManager,
  booking: {
    id: string;
    item_title: string;
    renter_id: string;
    lender_id: string;
  },
  completedAt: Date,
  cause: Cause,
): Promise<void> {
  const closesAt = reviewUntil(completedAt);
  const opened = await insertReviewWindow(tx, {
    bookingId: booking.id,
    completedAt,
    remindAt: reviewReminderAt(completedAt),
    closesAt,
  });
  if (!opened) return;
  await addToOutbox(
    tx,
    createEnvelope(
      ReviewInvitedV1,
      {
        bookingId: booking.id,
        itemTitle: booking.item_title,
        renterId: booking.renter_id,
        lenderId: booking.lender_id,
        askUserIds: [booking.renter_id, booking.lender_id],
        reviewUntil: closesAt.toISOString(),
        round: 1,
      },
      options(cause),
    ),
  );
}

/**
 * Makes the booking's hidden reviews public, each with `review.created`
 * carrying the reviewed person's new stars: when the second review
 * arrives, or when the window closes with only one.
 */
export async function publishBookingReviews(
  tx: EntityManager,
  bookingId: string,
  at: Date,
  cause: Cause,
): Promise<number> {
  const ids = await publishReviewsOf(tx, bookingId, at);
  for (const id of ids) {
    const review = await findReview(tx, id);
    if (!review) continue;
    await addToOutbox(
      tx,
      createEnvelope(
        ReviewCreatedV1,
        {
          reviewId: review.id,
          bookingId,
          itemTitle: review.item_title,
          authorId: review.author_id,
          subjectId: review.subject_id,
          rating: review.rating,
          subject: await ratingSummary(tx, review.subject_id),
        },
        options(cause),
      ),
    );
  }
  return ids.length;
}

function options(cause: Cause): CreateEnvelopeOptions {
  return cause ?? {};
}
