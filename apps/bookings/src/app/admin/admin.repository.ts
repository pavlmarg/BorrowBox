import type { EntityManager } from 'typeorm';
import {
  ADMIN_LIST_LIMIT,
  type AdminCaseKind,
  type AdminQueueCounts,
  type HandoffAnswer,
  type HandoffPhase,
  type ReportAction,
  type ReportReason,
} from '@borrowbox/contracts';

/**
 * Bookings' admin queries (ADR-0031). Lists are oldest first and capped at
 * `ADMIN_LIST_LIMIT`: an admin works through them from the top.
 */

/** The audit trail, written in the transaction of the change or the look. */
export async function recordAdminAction(
  tx: EntityManager,
  action: {
    adminId: string;
    action: string;
    targetId: string;
    note: string | null;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO admin_actions (admin_id, action, target_id, note)
     VALUES ($1, $2, $3, $4)`,
    [action.adminId, action.action, action.targetId, action.note],
  );
}

export async function adminCounts(
  tx: EntityManager,
): Promise<AdminQueueCounts> {
  const [row]: Array<{
    in_review: number;
    disputes: number;
    message_reports: number;
    review_reports: number;
  }> = await tx.query(
    `SELECT
       (SELECT count(*)::int FROM bookings
         WHERE review_reason IS NOT NULL
           AND status IN ('PAID', 'CONFIRMED', 'PICKED_UP')) AS in_review,
       (SELECT count(*)::int FROM bookings WHERE status = 'DISPUTED') AS disputes,
       (SELECT count(DISTINCT message_id)::int FROM message_reports
         WHERE resolved_at IS NULL) AS message_reports,
       (SELECT count(DISTINCT review_id)::int FROM review_reports
         WHERE resolved_at IS NULL) AS review_reports`,
  );
  return {
    inReview: row.in_review,
    disputes: row.disputes,
    messageReports: row.message_reports,
    reviewReports: row.review_reports,
  };
}

/** The ids of the bookings waiting for an admin, oldest change first. */
export async function caseIds(
  tx: EntityManager,
  kind: AdminCaseKind,
): Promise<string[]> {
  const rows: Array<{ id: string }> =
    kind === 'REVIEW'
      ? await tx.query(
          `SELECT id FROM bookings
            WHERE review_reason IS NOT NULL
              AND status IN ('PAID', 'CONFIRMED', 'PICKED_UP')
            ORDER BY updated_at, id LIMIT $1`,
          [ADMIN_LIST_LIMIT],
        )
      : await tx.query(
          `SELECT id FROM bookings WHERE status = 'DISPUTED'
            ORDER BY updated_at, id LIMIT $1`,
          [ADMIN_LIST_LIMIT],
        );
  return rows.map((r) => r.id);
}

export async function answersOfBooking(
  tx: EntityManager,
  bookingId: string,
): Promise<
  Array<{ phase: HandoffPhase; user_id: string; answer: HandoffAnswer }>
> {
  return tx.query(
    `SELECT phase, user_id, answer FROM handoff_answers
      WHERE booking_id = $1 ORDER BY phase DESC`,
    [bookingId],
  );
}

export async function handoffsOfBooking(
  tx: EntityManager,
  bookingId: string,
): Promise<Array<{ phase: HandoffPhase; method: string; at: Date }>> {
  return tx.query(
    `SELECT phase, method, at FROM handoffs
      WHERE booking_id = $1 ORDER BY at`,
    [bookingId],
  );
}

export interface ReportRow {
  reporterId: string;
  reason: ReportReason;
  at: string;
}

export interface ReportedMessageRow {
  message_id: string;
  conversation_id: string;
  item_id: string;
  item_title: string;
  sender_id: string | null;
  sender_name: string | null;
  body: string | null;
  deleted: boolean;
  removed_at: Date | null;
  created_at: Date;
  reports: ReportRow[];
}

/** Messages with open reports, each with all its open reports. */
export async function reportedMessages(
  tx: EntityManager,
): Promise<ReportedMessageRow[]> {
  return tx.query(
    `SELECT m.id AS message_id, m.conversation_id, c.item_id, c.item_title,
            m.sender_id, u.display_name AS sender_name, m.body, m.deleted,
            m.removed_at, m.created_at,
            json_agg(json_build_object(
              'reporterId', r.reporter_id, 'reason', r.reason,
              'at', r.created_at) ORDER BY r.created_at) AS reports
       FROM message_reports r
       JOIN messages m ON m.id = r.message_id
       JOIN conversations c ON c.id = m.conversation_id
       LEFT JOIN users u ON u.user_id = m.sender_id
      WHERE r.resolved_at IS NULL
      GROUP BY m.id, c.id, u.display_name
      ORDER BY min(r.created_at), m.id
      LIMIT $1`,
    [ADMIN_LIST_LIMIT],
  );
}

/** Reviews with open reports, each with all its open reports. */
export async function reportedReviews(
  tx: EntityManager,
): Promise<Array<{ review_id: string; reports: ReportRow[] }>> {
  return tx.query(
    `SELECT review_id,
            json_agg(json_build_object(
              'reporterId', reporter_id, 'reason', reason,
              'at', created_at) ORDER BY created_at) AS reports
       FROM review_reports
      WHERE resolved_at IS NULL
      GROUP BY review_id
      ORDER BY min(created_at), review_id
      LIMIT $1`,
    [ADMIN_LIST_LIMIT],
  );
}

export interface LockedMessage {
  id: string;
  conversation_id: string;
  kind: string;
  sender_id: string | null;
  deleted: boolean;
  removed_at: Date | null;
}

export async function lockMessage(
  tx: EntityManager,
  id: string,
): Promise<LockedMessage | null> {
  const [row] = await tx.query(
    `SELECT id, conversation_id, kind, sender_id, deleted, removed_at
       FROM messages WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return row ?? null;
}

/** Takes the text out of a message; its row keeps the thread's order. */
export async function removeMessage(
  tx: EntityManager,
  id: string,
): Promise<void> {
  await tx.query(
    `UPDATE messages SET removed_at = now(), body = NULL
      WHERE id = $1 AND removed_at IS NULL`,
    [id],
  );
}

/** Closes the message's open reports. @returns how many were open */
export async function resolveMessageReports(
  tx: EntityManager,
  messageId: string,
  resolution: ReportAction,
): Promise<number> {
  // TypeORM returns [rows, rowCount] for UPDATE … RETURNING.
  const [rows]: [unknown[], number] = await tx.query(
    `UPDATE message_reports SET resolved_at = now(), resolution = $2
      WHERE message_id = $1 AND resolved_at IS NULL RETURNING reporter_id`,
    [messageId, resolution],
  );
  return rows.length;
}

export async function lockReview(
  tx: EntityManager,
  id: string,
): Promise<{ id: string } | null> {
  const [row] = await tx.query(
    `SELECT id FROM reviews WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return row ?? null;
}

/** A person's most recent bookings on either side. */
export async function recentBookingIds(
  tx: EntityManager,
  userId: string,
  limit: number,
): Promise<string[]> {
  const rows: Array<{ id: string }> = await tx.query(
    `SELECT id FROM bookings
      WHERE renter_id = $1 OR lender_id = $1
      ORDER BY created_at DESC, id DESC LIMIT $2`,
    [userId, limit],
  );
  return rows.map((r) => r.id);
}

/** How often others reported the person's messages and reviews. */
export async function reportsAgainst(
  tx: EntityManager,
  userId: string,
): Promise<{ messages: number; reviews: number }> {
  const [row]: Array<{ messages: number; reviews: number }> = await tx.query(
    `SELECT
       (SELECT count(*)::int FROM message_reports r
          JOIN messages m ON m.id = r.message_id
         WHERE m.sender_id = $1) AS messages,
       (SELECT count(*)::int FROM review_reports r
          JOIN reviews v ON v.id = r.review_id
         WHERE v.author_id = $1) AS reviews`,
    [userId],
  );
  return row;
}
