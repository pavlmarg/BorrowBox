import { defineEvent } from '../events/envelope';
import { hasContactDetails } from '../messaging/contacts';
import type { ReportReason } from '../messaging/messaging';
import type { BookingParty } from './bookings';

/**
 * Reviews and trust signals (ADR-0030), a module of Bookings like
 * Messaging. After a booking completes, the renter and the lender may each
 * review the other once: 1–5 stars and optional text. A review stays
 * hidden until both have written theirs or the window closes, so neither
 * answers the other's. The person reviewed may reply once, in public.
 */

export const REVIEW_WINDOW_DAYS = 14;
/** One reminder to those who haven't reviewed, this long after completion. */
export const REVIEW_REMINDER_DAYS = 7;
export const REVIEW_RATING_MIN = 1;
export const REVIEW_RATING_MAX = 5;
export const REVIEW_TEXT_MAX_LENGTH = 1000;
export const REVIEW_REPLY_MAX_LENGTH = 500;
export const REVIEW_LIST_LIMIT_DEFAULT = 10;
export const REVIEW_LIST_LIMIT_MAX = 50;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Until when the two may review a booking completed at `completedAt`. */
export function reviewUntil(completedAt: Date): Date {
  return new Date(completedAt.getTime() + REVIEW_WINDOW_DAYS * DAY_MS);
}

/** When those who haven't reviewed get the reminder. */
export function reviewReminderAt(completedAt: Date): Date {
  return new Date(completedAt.getTime() + REVIEW_REMINDER_DAYS * DAY_MS);
}

/** Review texts and replies: optional, bounded, no contact details. */
export function reviewTextProblem(
  text: string,
  max: number,
): 'TOO_LONG' | 'CONTACT_DETAILS' | null {
  const trimmed = text.trim();
  if (trimmed.length > max) return 'TOO_LONG';
  if (hasContactDetails(trimmed)) return 'CONTACT_DETAILS';
  return null;
}

/**
 * A person's stars as integers (no floats on the bus): the average is
 * `total / count`, shown to one decimal.
 */
export interface RatingSummary {
  count: number;
  total: number;
}

/** The average to one decimal, or null without reviews. */
export function ratingAverage(summary: RatingSummary): number | null {
  return summary.count > 0
    ? Math.round((summary.total / summary.count) * 10) / 10
    : null;
}

export interface ReviewView {
  id: string;
  bookingId: string;
  itemId: string;
  itemTitle: string;
  /** The writer; their name is null once their account is erased ("former member"). */
  author: BookingParty;
  /** Which side the writer was on. */
  authorRole: 'RENTER' | 'LENDER';
  rating: number;
  text: string | null;
  /** The reviewed person's public reply, if any. */
  reply: string | null;
  repliedAt: string | null;
  /** Null while hidden (only its writer sees it then). */
  publishedAt: string | null;
  /** The booking had a damage claim (ADR-0028). */
  hadClaim: boolean;
  createdAt: string;
}

/** Reviewing one booking, as one of its two people sees it. */
export interface BookingReviewsView {
  bookingId: string;
  /** True while the caller may still write theirs. */
  canReview: boolean;
  /** Until when reviews can be written; null if the booking didn't complete. */
  reviewUntil: string | null;
  /** The caller's own review, even while hidden. */
  mine: ReviewView | null;
  /** The other's review about the caller, once public. */
  theirs: ReviewView | null;
  /** Whether the other has written theirs (never what, while hidden). */
  otherReviewed: boolean;
}

/**
 * What helps decide whether to trust someone (ADR-0030, R7): signals, not
 * a single score. Public, like the profile.
 */
export interface TrustSignals {
  userId: string;
  /** One decimal, or null without reviews. */
  ratingAverage: number | null;
  ratingCount: number;
  /** Bookings completed, as renter or lender. */
  completedRentals: number;
  emailVerified: boolean;
  /**
   * Stripe Identity checked their ID (ADR-0032), or Stripe verified them
   * when they set up payouts (lenders).
   */
  idVerified: boolean;
}

// --- requests ---------------------------------------------------------------

export interface WriteReviewRequest {
  bookingId: string;
  rating: number;
  text?: string;
}

export interface ReplyToReviewRequest {
  reviewId: string;
  reply: string;
}

export interface ReportReviewRequest {
  reviewId: string;
  reason: ReportReason;
}

export interface UserReviewsRequest {
  userId: string;
  cursor?: string;
  limit?: number;
}

/** Published reviews about the person, newest first. */
export interface UserReviewsResponse {
  reviews: ReviewView[];
  nextCursor: string | null;
}

export interface TrustSignalsRequest {
  userId: string;
}

// --- events -------------------------------------------------------------------

/**
 * A booking completed (round 1) or a week passed without both reviews
 * (round 2): Notifications asks those listed to review.
 */
export interface ReviewInvitedV1Payload {
  bookingId: string;
  itemTitle: string;
  renterId: string;
  lenderId: string;
  /** Who is asked: both in round 1, those who haven't reviewed in round 2. */
  askUserIds: string[];
  reviewUntil: string;
  round: 1 | 2;
}
export const ReviewInvitedV1 = defineEvent<ReviewInvitedV1Payload>()(
  'review.invited',
  1,
);

/**
 * A review became public (ADR-0030). No text travels: consumers need the
 * stars. `subject` is the reviewed person's new summary, so a consumer keeps
 * the newest one (by `occurredAt`) and never adds up events itself.
 */
export interface ReviewCreatedV1Payload {
  reviewId: string;
  bookingId: string;
  itemTitle: string;
  authorId: string;
  subjectId: string;
  rating: number;
  subject: RatingSummary;
}
export const ReviewCreatedV1 = defineEvent<ReviewCreatedV1Payload>()(
  'review.created',
  1,
);

/**
 * An admin removed a public review (ADR-0031). The writer is told why
 * (`note`); `subject` is the reviewed person's new summary.
 */
export interface ReviewRemovedV1Payload {
  reviewId: string;
  bookingId: string;
  authorId: string;
  subjectId: string;
  itemTitle: string;
  note: string;
  subject: RatingSummary;
}
export const ReviewRemovedV1 = defineEvent<ReviewRemovedV1Payload>()(
  'review.removed',
  1,
);
