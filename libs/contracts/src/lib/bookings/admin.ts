import { defineEvent } from '../events/envelope';
import type { AdminNoteRequest, ReportAction } from '../admin/admin';
import type { ReportReason } from '../messaging/messaging';
import type { BookingView } from './bookings';
import type { ClaimView } from './claims';
import type { ConditionPhotoView } from './condition-photos';
import type { BookingSnapshotV1 } from './events';
import type {
  BookingReviewReason,
  HandoffAnswer,
  HandoffPhase,
} from './handoff';
import type { ReviewView } from './reviews';

/**
 * Bookings' part of the admin area (ADR-0031): handoffs under review
 * (ADR-0026), disputes (ADR-0028), and reported messages and reviews.
 * Every decision goes through the same code as the people's own actions
 * and is written to `admin_actions` with its note.
 */

/** What an admin decides about a handoff nobody could confirm. */
export const HANDOFF_DECISIONS = [
  'PICKED_UP',
  'NO_HANDOFF',
  'RETURNED',
] as const;
/**
 * `PICKED_UP` / `NO_HANDOFF` (A4: expires, full refund) for a pickup;
 * `RETURNED` for a return (A5: the lender may then claim the deposit).
 */
export type HandoffDecision = (typeof HANDOFF_DECISIONS)[number];

export const ADMIN_CASE_KINDS = ['REVIEW', 'DISPUTE'] as const;
/** Handoffs under review, or disputed bookings. */
export type AdminCaseKind = (typeof ADMIN_CASE_KINDS)[number];

/** A booking as an admin sees it: no caller's side. */
export type AdminBookingView = Omit<BookingView, 'role' | 'itemBookable'>;

/** Everything an admin needs to decide a case, unmasked (A3, logged). */
export interface AdminCaseView {
  booking: AdminBookingView;
  /** The "did it happen?" answers, per handoff. */
  answers: Array<{
    phase: HandoffPhase;
    lender: HandoffAnswer | null;
    renter: HandoffAnswer | null;
  }>;
  /** The handoffs recorded so far. */
  handoffs: Array<{ phase: HandoffPhase; method: string; at: string }>;
  claim: ClaimView | null;
  /** Both people's condition photos, with 5-minute links (ADR-0027). */
  photos: ConditionPhotoView[];
}

export interface AdminCasesRequest {
  kind: AdminCaseKind;
}

export interface AdminCasesResponse {
  /** Oldest first, up to `ADMIN_LIST_LIMIT`. */
  cases: AdminBookingView[];
}

export interface AdminCaseRequest {
  bookingId: string;
}

export interface DecideHandoffRequest extends AdminNoteRequest {
  bookingId: string;
  decision: HandoffDecision;
}

export interface DecideDisputeRequest extends AdminNoteRequest {
  bookingId: string;
  /** What goes to the lender from the deposit: 0 to the claimed amount. */
  awardCents: number;
}

/** A reported message with everyone's reports on it, unmasked (A3). */
export interface AdminMessageReport {
  messageId: string;
  conversationId: string;
  itemId: string;
  itemTitle: string;
  senderId: string | null;
  senderName: string | null;
  /** The text as written, or null if erased or removed. */
  text: string | null;
  sentAt: string;
  reports: Array<{ reporterId: string; reason: ReportReason; at: string }>;
}

/** A reported review with its reports. */
export interface AdminReviewReport {
  review: ReviewView;
  subjectId: string;
  reports: Array<{ reporterId: string; reason: ReportReason; at: string }>;
}

export interface AdminMessageReportsResponse {
  reports: AdminMessageReport[];
}

export interface AdminReviewReportsResponse {
  reports: AdminReviewReport[];
}

export interface DecideMessageReportRequest extends AdminNoteRequest {
  messageId: string;
  action: ReportAction;
}

export interface DecideReviewReportRequest extends AdminNoteRequest {
  reviewId: string;
  action: ReportAction;
}

/** How much waits in each of Bookings' queues. */
export interface AdminQueueCounts {
  inReview: number;
  disputes: number;
  messageReports: number;
  reviewReports: number;
}

/** What Bookings knows about one person, for the admin's look at them. */
export interface AdminUserBookings {
  userId: string;
  /** Their most recent bookings on either side, newest first (≤20). */
  bookings: AdminBookingView[];
  /** Reports others made about their messages, and their reviews. */
  messageReportsAgainst: number;
  reviewReportsAgainst: number;
}

export interface AdminUserRequest {
  userId: string;
}

// --- events -------------------------------------------------------------------

/**
 * An admin settled a handoff under review (ADR-0031). For the emails: the
 * booking's own event (`booking.picked_up`, `.expired`, `.returned`) went
 * out in the same transaction and carries the money's side.
 */
export interface BookingReviewResolvedV1Payload extends BookingSnapshotV1 {
  reason: BookingReviewReason;
  decision: HandoffDecision;
  /** The statement of reasons both are emailed. */
  note: string;
}
export const BookingReviewResolvedV1 =
  defineEvent<BookingReviewResolvedV1Payload>()('booking.review_resolved', 1);
