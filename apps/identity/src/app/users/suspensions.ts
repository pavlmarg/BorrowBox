import type { EntityManager } from 'typeorm';
import type { SuspensionReason, SuspensionView } from '@borrowbox/contracts';
import { IdentityError } from '../rpc/rpc-errors';

interface SuspensionRow {
  id: string;
  reason: SuspensionReason;
  note: string;
  created_at: Date;
  until: Date | null;
  lifted_at: Date | null;
}

/**
 * The account's suspension in force (ADR-0031): not lifted and not past its
 * end. A suspension that ran out needs no event: everyone compares `until`
 * with the clock.
 */
export async function activeSuspension(
  db: EntityManager,
  userId: string,
  now = new Date(),
): Promise<(SuspensionView & { id: string }) | null> {
  const [row]: SuspensionRow[] = await db.query(
    `SELECT id, reason, note, created_at, until, lifted_at FROM suspensions
      WHERE user_id = $1 AND lifted_at IS NULL
        AND (until IS NULL OR until > $2)`,
    [userId, now],
  );
  return row ? toView(row) : null;
}

/** Every suspension of the account, newest first (for its export). */
export async function listSuspensions(
  db: EntityManager,
  userId: string,
): Promise<Array<SuspensionView & { liftedAt: string | null }>> {
  const rows: SuspensionRow[] = await db.query(
    `SELECT id, reason, note, created_at, until, lifted_at FROM suspensions
      WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  return rows.map((r) => ({
    reason: r.reason,
    note: r.note,
    since: r.created_at.toISOString(),
    until: r.until?.toISOString() ?? null,
    liftedAt: r.lifted_at?.toISOString() ?? null,
  }));
}

/**
 * Refuses a sign-in (or a token for it) while the account is suspended.
 * Only called once the password or Google has proved who it is, so the
 * answer reveals nothing to a stranger.
 */
export async function assertNotSuspended(
  db: EntityManager,
  userId: string,
): Promise<void> {
  if (await activeSuspension(db, userId)) {
    throw new IdentityError(
      'ACCOUNT_SUSPENDED',
      'This account is suspended; the email we sent explains why',
    );
  }
}

function toView(row: SuspensionRow): SuspensionView & { id: string } {
  return {
    id: row.id,
    reason: row.reason,
    note: row.note,
    since: row.created_at.toISOString(),
    until: row.until?.toISOString() ?? null,
  };
}
