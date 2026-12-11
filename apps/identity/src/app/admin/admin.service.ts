import { Inject, Injectable } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import type { AuthUser } from '@borrowbox/auth';
import {
  adminNote,
  createEnvelope,
  UserSuspendedV1,
  UserUnsuspendedV1,
  type AdminUserView,
  type UserRole,
} from '@borrowbox/contracts';
import { addToOutbox } from '@borrowbox/outbox';
import { DATA_SOURCE } from '@borrowbox/service-kit';
import { AccountMailer, findRecipient } from '../email/account-mailer';
import { IdentityError } from '../rpc/rpc-errors';
import { activeSuspension } from '../users/suspensions';
import type {
  AdminFindUserDto,
  SuspendUserDto,
  UnsuspendUserDto,
} from './admin.dto';
import { recordAdminAction } from './admin-actions';

const NOT_FOUND = () => new IdentityError('NOT_FOUND', 'Account not found');
const invalid = (field: string) =>
  new IdentityError('VALIDATION_FAILED', `Invalid fields: ${field}`);

interface AdminUserRow {
  id: string;
  email: string;
  display_name: string | null;
  role: UserRole;
  email_verified_at: Date | null;
  created_at: Date;
  deleted_at: Date | null;
  id_verified: boolean;
}

/**
 * Identity's part of the admin area (ADR-0031): finding an account and
 * suspending it. The caller is an admin who signed in within 30 minutes
 * (`RpcAdminGuard`). Every change is written to `admin_actions` with its
 * note in the same transaction, and the person is emailed the reasons.
 */
@Injectable()
export class AdminService {
  constructor(
    @Inject(DATA_SOURCE) private readonly dataSource: DataSource,
    private readonly mailer: AccountMailer,
  ) {}

  async find(dto: AdminFindUserDto): Promise<AdminUserView> {
    if (Boolean(dto.email) === Boolean(dto.userId)) {
      throw invalid('email or userId');
    }
    const db = this.dataSource.manager;
    const [row]: Array<{ id: string }> = dto.email
      ? await db.query(`SELECT id FROM users WHERE lower(email) = lower($1)`, [
          dto.email,
        ])
      : await db.query(`SELECT id FROM users WHERE id = $1`, [dto.userId]);
    if (!row) throw NOT_FOUND();
    return this.view(db, row.id);
  }

  /**
   * Suspends the account: signs it out everywhere, writes `user.suspended`
   * (Catalog hides its items, Bookings cancels what hasn't started) and,
   * after the commit, emails the reasons. Replaces a suspension already
   * in force. Admins can't be suspended (remove the role first).
   */
  async suspend(
    admin: AuthUser,
    dto: SuspendUserDto,
    correlationId: string,
    now = new Date(),
  ): Promise<AdminUserView> {
    const note = adminNote(dto.note);
    if (!note) throw invalid('note');
    const until = dto.until ? new Date(dto.until) : null;
    if (until && until.getTime() <= now.getTime()) throw invalid('until');

    const result = await this.dataSource.transaction(async (tx) => {
      const target = await lockLiveUser(tx, dto.userId);
      if (target.role === 'ADMIN' || target.id === admin.userId) {
        throw new IdentityError('FORBIDDEN', 'Admins cannot be suspended');
      }
      await tx.query(
        `UPDATE suspensions SET lifted_at = $2, lifted_by = $3
          WHERE user_id = $1 AND lifted_at IS NULL`,
        [target.id, now, admin.userId],
      );
      await tx.query(
        `INSERT INTO suspensions (user_id, reason, note, suspended_by, created_at, until)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [target.id, dto.reason, note, admin.userId, now, until],
      );
      await tx.query(
        `UPDATE refresh_tokens SET revoked_at = $2
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [target.id, now],
      );
      await addToOutbox(
        tx,
        createEnvelope(
          UserSuspendedV1,
          { userId: target.id, until: until?.toISOString() ?? null },
          { correlationId },
        ),
      );
      await recordAdminAction(tx, {
        adminId: admin.userId,
        action: 'SUSPEND',
        targetId: target.id,
        note,
      });
      return {
        to: await findRecipient(tx, target.id),
        view: await this.view(tx, target.id, now),
      };
    });
    if (result.to) {
      const to = result.to;
      this.mailer.later('a suspension notice', () =>
        this.mailer.sendSuspended(to, dto.reason, note, until),
      );
    }
    return result.view;
  }

  /** Lifts the suspension in force; a no-op (no event, no email) without one. */
  async unsuspend(
    admin: AuthUser,
    dto: UnsuspendUserDto,
    correlationId: string,
    now = new Date(),
  ): Promise<AdminUserView> {
    const note = adminNote(dto.note);
    if (!note) throw invalid('note');
    const result = await this.dataSource.transaction(async (tx) => {
      const target = await lockLiveUser(tx, dto.userId);
      const current = await activeSuspension(tx, target.id, now);
      if (!current) {
        return { to: null, view: await this.view(tx, target.id, now) };
      }
      await tx.query(
        `UPDATE suspensions SET lifted_at = $2, lifted_by = $3 WHERE id = $1`,
        [current.id, now, admin.userId],
      );
      await addToOutbox(
        tx,
        createEnvelope(
          UserUnsuspendedV1,
          { userId: target.id },
          { correlationId },
        ),
      );
      await recordAdminAction(tx, {
        adminId: admin.userId,
        action: 'UNSUSPEND',
        targetId: target.id,
        note,
      });
      return {
        to: await findRecipient(tx, target.id),
        view: await this.view(tx, target.id, now),
      };
    });
    if (result.to) {
      const to = result.to;
      this.mailer.later('an unsuspension notice', () =>
        this.mailer.sendUnsuspended(to),
      );
    }
    return result.view;
  }

  private async view(
    db: EntityManager,
    userId: string,
    now = new Date(),
  ): Promise<AdminUserView> {
    const [row]: AdminUserRow[] = await db.query(
      `SELECT u.id, u.email, u.display_name, u.role, u.email_verified_at,
              u.created_at, u.deleted_at,
              EXISTS (SELECT 1 FROM id_verifications v
                       WHERE v.user_id = u.id AND v.status = 'VERIFIED') AS id_verified
         FROM users u WHERE u.id = $1`,
      [userId],
    );
    if (!row) throw NOT_FOUND();
    const suspension = await activeSuspension(db, userId, now);
    const deleted = row.deleted_at !== null;
    return {
      id: row.id,
      email: deleted ? null : row.email,
      displayName: row.display_name,
      role: row.role,
      emailVerified: row.email_verified_at !== null,
      idVerified: row.id_verified,
      createdAt: row.created_at.toISOString(),
      deleted,
      suspension: suspension
        ? {
            reason: suspension.reason,
            note: suspension.note,
            since: suspension.since,
            until: suspension.until,
          }
        : null,
    };
  }
}

async function lockLiveUser(
  tx: EntityManager,
  userId: string,
): Promise<{ id: string; role: UserRole }> {
  const [row]: Array<{ id: string; role: UserRole }> = await tx.query(
    `SELECT id, role FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
    [userId],
  );
  if (!row) throw NOT_FOUND();
  return row;
}
