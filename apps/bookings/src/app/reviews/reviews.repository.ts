import type { EntityManager } from 'typeorm';
import type {
  ProfilePhotoUrls,
  RatingSummary,
  ReportReason,
  ReviewView,
} from '@borrowbox/contracts';

/**
 * Reviews (ADR-0030): one per booking and writer, hidden (`published_at`
 * null) until both wrote theirs or the window closed; an admin may remove
 * a public one. Fixed SQL only; `$n` parameters throughout.
 */

export interface ReviewRow {
  id: string;
  booking_id: string;
  author_id: string;
  subject_id: string;
  author_role: 'RENTER' | 'LENDER';
  rating: number;
  body: string | null;
  reply: string | null;
  replied_at: Date | null;
  had_claim: boolean;
  created_at: Date;
  published_at: Date | null;
  removed_at: Date | null;
  // Joined:
  item_id: string;
  item_title: string;
  author_name: string | null;
  author_photo: ProfilePhotoUrls | null;
}

const SELECT_REVIEWS = `
  SELECT r.*, b.item_id, b.item_title,
         u.display_name AS author_name, u.photo AS author_photo
    FROM reviews r
    JOIN bookings b ON b.id = r.booking_id
    LEFT JOIN users u ON u.user_id = r.author_id`;

export function toReviewView(row: ReviewRow): ReviewView {
  return {
    id: row.id,
    bookingId: row.booking_id,
    itemId: row.item_id,
    itemTitle: row.item_title,
    author: {
      userId: row.author_id,
      displayName: row.author_name,
      photo: row.author_photo ?? null,
    },
    authorRole: row.author_role,
    rating: row.rating,
    text: row.body,
    reply: row.reply,
    repliedAt: row.replied_at?.toISOString() ?? null,
    publishedAt: row.published_at?.toISOString() ?? null,
    hadClaim: row.had_claim,
    createdAt: row.created_at.toISOString(),
  };
}

export async function findReview(
  tx: EntityManager,
  id: string,
): Promise<ReviewRow | null> {
  const [row] = await tx.query(SELECT_REVIEWS + ' WHERE r.id = $1', [id]);
  return row ?? null;
}

/** The booking's reviews (at most two). */
export async function reviewsOfBooking(
  tx: EntityManager,
  bookingId: string,
): Promise<ReviewRow[]> {
  return tx.query(SELECT_REVIEWS + ' WHERE r.booking_id = $1', [bookingId]);
}

export async function insertReview(
  tx: EntityManager,
  review: {
    id: string;
    bookingId: string;
    authorId: string;
    subjectId: string;
    authorRole: 'RENTER' | 'LENDER';
    rating: number;
    body: string | null;
    hadClaim: boolean;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO reviews (id, booking_id, author_id, subject_id, author_role,
                          rating, body, had_claim)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      review.id,
      review.bookingId,
      review.authorId,
      review.subjectId,
      review.authorRole,
      review.rating,
      review.body,
      review.hadClaim,
    ],
  );
}

/** Makes the booking's hidden reviews public; returns the ids published. */
export async function publishReviewsOf(
  tx: EntityManager,
  bookingId: string,
  at: Date,
): Promise<string[]> {
  // TypeORM returns [rows, rowCount] for UPDATE … RETURNING.
  const [rows]: [Array<{ id: string }>, number] = await tx.query(
    `UPDATE reviews SET published_at = $2
      WHERE booking_id = $1 AND published_at IS NULL
      RETURNING id`,
    [bookingId, at],
  );
  return rows.map((r) => r.id);
}

export async function setReply(
  tx: EntityManager,
  id: string,
  reply: string,
): Promise<void> {
  await tx.query(
    `UPDATE reviews SET reply = $2, replied_at = now() WHERE id = $1`,
    [id, reply],
  );
}

export async function markReviewRemoved(
  tx: EntityManager,
  id: string,
): Promise<boolean> {
  // TypeORM returns [rows, rowCount] for UPDATE … RETURNING.
  const [rows]: [unknown[], number] = await tx.query(
    `UPDATE reviews SET removed_at = now()
      WHERE id = $1 AND removed_at IS NULL RETURNING id`,
    [id],
  );
  return rows.length > 0;
}

/** The person's stars: public, not removed. */
export async function ratingSummary(
  tx: EntityManager,
  subjectId: string,
): Promise<RatingSummary> {
  const [row]: Array<{ count: number; total: number }> = await tx.query(
    `SELECT count(*)::int AS count, COALESCE(sum(rating), 0)::int AS total
       FROM reviews
      WHERE subject_id = $1 AND published_at IS NOT NULL AND removed_at IS NULL`,
    [subjectId],
  );
  return { count: row.count, total: row.total };
}

/** Public reviews about the person, newest first, after `after`. */
export async function listPublicReviews(
  tx: EntityManager,
  subjectId: string,
  limit: number,
  after: { at: Date; id: string } | null,
): Promise<ReviewRow[]> {
  return tx.query(
    SELECT_REVIEWS +
      ` WHERE r.subject_id = $1 AND r.published_at IS NOT NULL
          AND r.removed_at IS NULL
          AND ($3::timestamptz IS NULL OR (r.published_at, r.id) < ($3, $4::uuid))
        ORDER BY r.published_at DESC, r.id DESC
        LIMIT $2`,
    [subjectId, limit, after?.at ?? null, after?.id ?? null],
  );
}

// --- windows -------------------------------------------------------------------

export interface ReviewWindowRow {
  booking_id: string;
  completed_at: Date;
  remind_at: Date;
  closes_at: Date;
  reminded_at: Date | null;
  closed_at: Date | null;
}

export async function insertReviewWindow(
  tx: EntityManager,
  window: {
    bookingId: string;
    completedAt: Date;
    remindAt: Date;
    closesAt: Date;
  },
): Promise<boolean> {
  const rows: unknown[] = await tx.query(
    `INSERT INTO review_windows (booking_id, completed_at, remind_at, closes_at)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING booking_id`,
    [window.bookingId, window.completedAt, window.remindAt, window.closesAt],
  );
  return rows.length > 0;
}

export async function findReviewWindow(
  tx: EntityManager,
  bookingId: string,
): Promise<ReviewWindowRow | null> {
  const [row] = await tx.query(
    `SELECT * FROM review_windows WHERE booking_id = $1`,
    [bookingId],
  );
  return row ?? null;
}

/** Claims the windows whose reminder is due (marks them reminded). */
export async function claimDueReminders(
  tx: EntityManager,
  now: Date,
): Promise<string[]> {
  // TypeORM returns [rows, rowCount] for UPDATE … RETURNING.
  const [rows]: [Array<{ booking_id: string }>, number] = await tx.query(
    `UPDATE review_windows SET reminded_at = $1
      WHERE booking_id IN (
        SELECT booking_id FROM review_windows
         WHERE reminded_at IS NULL AND closed_at IS NULL AND remind_at <= $1
         ORDER BY remind_at LIMIT 100 FOR UPDATE SKIP LOCKED)
      RETURNING booking_id`,
    [now],
  );
  return rows.map((r) => r.booking_id);
}

/** Claims the windows that closed (marks them closed). */
export async function claimClosedWindows(
  tx: EntityManager,
  now: Date,
): Promise<string[]> {
  // TypeORM returns [rows, rowCount] for UPDATE … RETURNING.
  const [rows]: [Array<{ booking_id: string }>, number] = await tx.query(
    `UPDATE review_windows SET closed_at = $1
      WHERE booking_id IN (
        SELECT booking_id FROM review_windows
         WHERE closed_at IS NULL AND closes_at <= $1
         ORDER BY closes_at LIMIT 100 FOR UPDATE SKIP LOCKED)
      RETURNING booking_id`,
    [now],
  );
  return rows.map((r) => r.booking_id);
}

// --- reports -------------------------------------------------------------------

/** Reporting the same review again keeps the first report. */
export async function insertReviewReport(
  tx: EntityManager,
  reviewId: string,
  reporterId: string,
  reason: ReportReason,
): Promise<void> {
  await tx.query(
    `INSERT INTO review_reports (review_id, reporter_id, reason)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [reviewId, reporterId, reason],
  );
}

/** Closes the review's open reports with the admin's decision. */
export async function resolveReviewReports(
  tx: EntityManager,
  reviewId: string,
  resolution: 'DISMISS' | 'REMOVE',
): Promise<number> {
  // TypeORM returns [rows, rowCount] for UPDATE … RETURNING.
  const [rows]: [unknown[], number] = await tx.query(
    `UPDATE review_reports SET resolved_at = now(), resolution = $2
      WHERE review_id = $1 AND resolved_at IS NULL RETURNING reporter_id`,
    [reviewId, resolution],
  );
  return rows.length;
}

// --- erasure and export ------------------------------------------------------

/**
 * ADR-0030 (R6): reviews about the erased person go (their profile is
 * gone); those they wrote stay without their name ("former member", the
 * name is already gone from `users`). Their reports go.
 */
export async function eraseReviewsOf(
  tx: EntityManager,
  userId: string,
): Promise<void> {
  await tx.query(`DELETE FROM reviews WHERE subject_id = $1`, [userId]);
  await tx.query(`DELETE FROM review_reports WHERE reporter_id = $1`, [userId]);
}

export async function reviewsByAuthor(
  tx: EntityManager,
  authorId: string,
): Promise<ReviewRow[]> {
  return tx.query(
    SELECT_REVIEWS + ' WHERE r.author_id = $1 ORDER BY r.created_at',
    [authorId],
  );
}

/** Reviews about the person that are public (hidden ones aren't theirs yet). */
export async function reviewsAbout(
  tx: EntityManager,
  subjectId: string,
): Promise<ReviewRow[]> {
  return tx.query(
    SELECT_REVIEWS +
      ` WHERE r.subject_id = $1 AND r.published_at IS NOT NULL
        ORDER BY r.published_at`,
    [subjectId],
  );
}

export async function reviewReportsBy(
  tx: EntityManager,
  reporterId: string,
): Promise<Array<{ review_id: string; reason: string; created_at: Date }>> {
  return tx.query(
    `SELECT review_id, reason, created_at FROM review_reports
      WHERE reporter_id = $1 ORDER BY created_at`,
    [reporterId],
  );
}
