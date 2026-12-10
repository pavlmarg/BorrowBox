import type { EntityManager } from 'typeorm';
import type { ProfilePhotoUrls, RatingSummary } from '@borrowbox/contracts';

/**
 * SQL: lender `l` is shown publicly: not erased, and not suspended now
 * (ADR-0031; a suspension past its end counts as lifted). Fixed SQL.
 */
export const LENDER_SHOWN =
  '(l.deleted_at IS NULL AND NOT EXISTS (' +
  ' SELECT 1 FROM lender_suspensions s WHERE s.user_id = l.user_id' +
  '    AND s.suspended AND (s.until IS NULL OR s.until > now())))';

/**
 * The `lenders` read model: every account's display name, profile photo
 * and bio, kept from Identity's events. Events may arrive late or out of
 * order, so:
 * - the newest `occurredAt` wins for the name, photo and bio;
 * - deletion is final: later name events never bring a deleted user back.
 */

/**
 * From `user.registered` or `user.profile_updated`; creates the row if
 * missing. `photo` or `bio` undefined (the event doesn't carry it) keeps
 * the stored one; null removes it.
 */
export async function saveLenderName(
  tx: EntityManager,
  userId: string,
  displayName: string,
  occurredAt: string,
  photo?: ProfilePhotoUrls | null,
  bio?: string | null,
): Promise<void> {
  await tx.query(
    `INSERT INTO lenders (user_id, display_name, name_updated_at, photo, bio)
     VALUES ($1, $2, $3, $4::jsonb, $6)
     ON CONFLICT (user_id) DO UPDATE
       SET display_name = EXCLUDED.display_name,
           name_updated_at = EXCLUDED.name_updated_at,
           photo = CASE WHEN $5 THEN EXCLUDED.photo ELSE lenders.photo END,
           bio = CASE WHEN $7 THEN EXCLUDED.bio ELSE lenders.bio END
       WHERE lenders.deleted_at IS NULL
         AND lenders.name_updated_at < EXCLUDED.name_updated_at`,
    [
      userId,
      displayName,
      occurredAt,
      photo ? JSON.stringify({ small: photo.small, large: photo.large }) : null,
      photo !== undefined,
      bio ?? null,
      bio !== undefined,
    ],
  );
}

/**
 * From `user.email_verified`. Ignored once the account is deleted, so a
 * late event can't bring the fact back.
 */
export async function saveLenderVerified(
  tx: EntityManager,
  userId: string,
  occurredAt: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO verified_lenders (user_id, verified_at)
     SELECT $1, $2
      WHERE NOT EXISTS (
        SELECT 1 FROM lenders WHERE user_id = $1 AND deleted_at IS NOT NULL)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, occurredAt],
  );
}

/** When the lender's email was verified, or null if Catalog doesn't know it is. */
export async function findLenderVerifiedAt(
  tx: EntityManager,
  lenderId: string,
): Promise<Date | null> {
  const [row] = await tx.query(
    `SELECT verified_at FROM verified_lenders WHERE user_id = $1`,
    [lenderId],
  );
  return row?.verified_at ?? null;
}

/**
 * From `user.deletion_requested`. Keeps a row with only the id even for a
 * user Catalog never heard of, so a late `user.registered` can't add the
 * name back.
 */
export async function markLenderDeleted(
  tx: EntityManager,
  userId: string,
  occurredAt: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO lenders (user_id, display_name, name_updated_at, deleted_at)
     VALUES ($1, NULL, $2, now())
     ON CONFLICT (user_id) DO UPDATE
       SET display_name = NULL,
           photo = NULL,
           bio = NULL,
           deleted_at = COALESCE(lenders.deleted_at, now())`,
    [userId, occurredAt],
  );
  await tx.query(`DELETE FROM verified_lenders WHERE user_id = $1`, [userId]);
  await tx.query(`DELETE FROM item_reports WHERE reporter_id = $1`, [userId]);
  await tx.query(`DELETE FROM lender_suspensions WHERE user_id = $1`, [userId]);
}

/** From `user.suspended` / `user.unsuspended` (ADR-0031); the newest event wins. */
export async function saveLenderSuspension(
  tx: EntityManager,
  userId: string,
  suspended: boolean,
  until: string | null,
  occurredAt: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO lender_suspensions (user_id, suspended, until, changed_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id) DO UPDATE
       SET suspended = EXCLUDED.suspended,
           until = EXCLUDED.until,
           changed_at = EXCLUDED.changed_at
       WHERE lender_suspensions.changed_at < EXCLUDED.changed_at`,
    [userId, suspended, suspended ? until : null, occurredAt],
  );
}

/**
 * From `review.created` / `review.removed` (ADR-0030): the person's stars
 * as Bookings counted them; the newest event wins, nothing is added up here.
 */
export async function saveLenderRating(
  tx: EntityManager,
  userId: string,
  summary: RatingSummary,
  occurredAt: string,
): Promise<void> {
  await tx.query(
    `UPDATE lenders
        SET rating_count = $2, rating_total = $3, rating_updated_at = $4
      WHERE user_id = $1 AND deleted_at IS NULL
        AND (rating_updated_at IS NULL OR rating_updated_at < $4)`,
    [userId, summary.count, summary.total, occurredAt],
  );
}

/**
 * Serialises, per lender, everything that adds, places or erases items: two
 * creates can't both slip under the item limit, a create can't run
 * alongside the account's erasure (and survive it), and two items placed at
 * once can't draw two offsets for one place (ADR-0011). Held until the
 * transaction ends. Different lenders never wait for each other (unless
 * their ids hash alike, which only costs a brief wait).
 */
export async function lockLenderItems(
  tx: EntityManager,
  lenderId: string,
): Promise<void> {
  // 1001: this lock's namespace among Catalog's advisory locks.
  await tx.query(`SELECT pg_advisory_xact_lock(1001, hashtext($1))`, [
    lenderId,
  ]);
}

/**
 * True while the account may not write: erased, or suspended now. Access
 * tokens outlive both by up to 15 minutes.
 */
export async function isLenderBlocked(
  tx: EntityManager,
  lenderId: string,
): Promise<boolean> {
  const [{ blocked }]: Array<{ blocked: boolean }> = await tx.query(
    `SELECT EXISTS (SELECT 1 FROM lenders
                     WHERE user_id = $1 AND deleted_at IS NOT NULL)
         OR EXISTS (SELECT 1 FROM lender_suspensions
                     WHERE user_id = $1 AND suspended
                       AND (until IS NULL OR until > now())) AS blocked`,
    [lenderId],
  );
  return blocked;
}

/** The live lender's stored name, photo and bio, for their data export; null if unknown or deleted. */
export async function findLenderProfile(
  tx: EntityManager,
  lenderId: string,
): Promise<{
  displayName: string;
  photo: ProfilePhotoUrls | null;
  bio: string | null;
  updatedAt: Date;
} | null> {
  const [row] = await tx.query(
    `SELECT display_name, photo, bio, name_updated_at FROM lenders
      WHERE user_id = $1 AND deleted_at IS NULL`,
    [lenderId],
  );
  return row
    ? {
        displayName: row.display_name,
        photo: row.photo ?? null,
        bio: row.bio ?? null,
        updatedAt: row.name_updated_at,
      }
    : null;
}
