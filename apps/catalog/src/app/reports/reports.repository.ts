import type { EntityManager } from 'typeorm';
import {
  ADMIN_LIST_LIMIT,
  type ItemReportReason,
  type ItemStatus,
  type ReportAction,
} from '@borrowbox/contracts';

/** Reported listings and Catalog's admin trail (ADR-0031). Fixed SQL only. */

/** Reporting the same item again keeps the first report. */
export async function insertItemReport(
  tx: EntityManager,
  report: {
    itemId: string;
    reporterId: string;
    reason: ItemReportReason;
    details: string | null;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO item_reports (item_id, reporter_id, reason, details)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [report.itemId, report.reporterId, report.reason, report.details],
  );
}

export interface ReportedItemRow {
  id: string;
  title: string;
  description: string;
  status: ItemStatus;
  lender_id: string;
  lender_name: string | null;
  cover_key: string | null;
  reports: Array<{
    reporterId: string;
    reason: ItemReportReason;
    details: string | null;
    at: string;
  }>;
}

/** Items (not deleted) with open reports, oldest report first. */
export async function reportedItems(
  tx: EntityManager,
): Promise<ReportedItemRow[]> {
  return tx.query(
    `SELECT i.id, i.title, i.description, i.status, i.lender_id,
            l.display_name AS lender_name,
            (SELECT ph.public_key FROM item_photos ph
              WHERE ph.item_id = i.id AND ph.status = 'READY'
              ORDER BY ph.position LIMIT 1) AS cover_key,
            json_agg(json_build_object(
              'reporterId', r.reporter_id, 'reason', r.reason,
              'details', r.details, 'at', r.created_at)
              ORDER BY r.created_at) AS reports
       FROM item_reports r
       JOIN items i ON i.id = r.item_id
       LEFT JOIN lenders l ON l.user_id = i.lender_id
      WHERE r.resolved_at IS NULL AND i.status <> 'DELETED'
      GROUP BY i.id, l.display_name
      ORDER BY min(r.created_at), i.id
      LIMIT $1`,
    [ADMIN_LIST_LIMIT],
  );
}

/** Closes the item's open reports. @returns how many were open */
export async function resolveItemReports(
  tx: EntityManager,
  itemId: string,
  resolution: ReportAction,
): Promise<number> {
  // TypeORM returns [rows, rowCount] for UPDATE … RETURNING.
  const [rows]: [unknown[], number] = await tx.query(
    `UPDATE item_reports SET resolved_at = now(), resolution = $2
      WHERE item_id = $1 AND resolved_at IS NULL RETURNING reporter_id`,
    [itemId, resolution],
  );
  return rows.length;
}

/** Any item, locked, for an admin's decision. */
export async function lockItemForAdmin(
  tx: EntityManager,
  itemId: string,
): Promise<{ id: string; status: ItemStatus; lender_id: string } | null> {
  const [row] = await tx.query(
    `SELECT id, status, lender_id FROM items WHERE id = $1 FOR UPDATE`,
    [itemId],
  );
  return row ?? null;
}

/** REMOVED (hidden, frozen), or back to PAUSED when restored. */
export async function setRemoved(
  tx: EntityManager,
  itemId: string,
  removed: boolean,
): Promise<void> {
  await tx.query(
    `UPDATE items
        SET status = CASE WHEN $2 THEN 'REMOVED' ELSE 'PAUSED' END,
            removed_at = CASE WHEN $2 THEN now() ELSE NULL END,
            updated_at = now()
      WHERE id = $1`,
    [itemId, removed],
  );
}

export async function removedItems(
  tx: EntityManager,
): Promise<
  Array<{ id: string; title: string; lender_id: string; removed_at: Date }>
> {
  return tx.query(
    `SELECT id, title, lender_id, removed_at FROM items
      WHERE status = 'REMOVED'
      ORDER BY removed_at DESC, id LIMIT $1`,
    [ADMIN_LIST_LIMIT],
  );
}

/** The caller's own reports, for `GET /me/export`. */
export async function itemReportsBy(
  tx: EntityManager,
  reporterId: string,
): Promise<
  Array<{
    item_id: string;
    reason: string;
    details: string | null;
    created_at: Date;
  }>
> {
  return tx.query(
    `SELECT item_id, reason, details, created_at FROM item_reports
      WHERE reporter_id = $1 ORDER BY created_at`,
    [reporterId],
  );
}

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
