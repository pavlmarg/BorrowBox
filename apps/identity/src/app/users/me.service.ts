import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import type { AuthUser } from '@borrowbox/auth';
import {
  UserDeletionRequestedV1,
  UserProfileUpdatedV1,
  UserRegisteredV1,
  createEnvelope,
  type IdentityDataExport,
  type Locale,
  type OAuthProvider,
  type UserProfile,
} from '@borrowbox/contracts';
import { addToOutbox } from '@borrowbox/outbox';
import { PasswordHasher } from '../auth/password-hasher';
import { DATA_SOURCE } from '@borrowbox/service-kit';
import type { IdentityConfig } from '../config';
import { AccountMailer, findRecipient } from '../email/account-mailer';
import type { ChangePasswordDto } from '../email/email-links.dto';
import { issueEmailToken } from '../email/email-tokens';
import { PhotoQueue } from '../photos/photo-queue';
import {
  profilePhotoUrls,
  removeUserPhotos,
} from '../photos/photos.repository';
import { IdentityError } from '../rpc/rpc-errors';
import { assertLiveSession } from './live-session';
import type { DeleteAccountDto, UpdateProfileDto } from './me.dto';
import { listSuspensions } from './suspensions';
import {
  announceProfile,
  findProfile,
  idVerificationStatus,
  loadProfile,
} from './user-profile';

/** Accounts without a password must have signed in this recently to delete themselves. */
export const REAUTH_MAX_AGE_MS = 5 * 60 * 1000;

/** What remains of a deleted account's identifying fields (kept for the row's constraints). */
export const anonymisedEmail = (userId: string) => `deleted+${userId}@invalid`;
export const ANONYMISED_DISPLAY_NAME = 'Deleted user';

const UNAUTHENTICATED = () =>
  new IdentityError('UNAUTHENTICATED', 'Authentication required');

@Injectable()
export class MeService {
  private readonly photosBaseUrl: string;

  constructor(
    @Inject(DATA_SOURCE) private readonly dataSource: DataSource,
    private readonly hasher: PasswordHasher,
    private readonly mailer: AccountMailer,
    private readonly photoQueue: PhotoQueue,
    config: ConfigService<IdentityConfig, true>,
  ) {
    this.photosBaseUrl = config.get('PHOTOS_BASE_URL', { infer: true });
  }

  async get(auth: AuthUser): Promise<UserProfile> {
    await assertLiveSession(this.dataSource.manager, auth);
    const profile = await findProfile(
      this.dataSource.manager,
      auth.userId,
      this.photosBaseUrl,
    );
    if (!profile) throw UNAUTHENTICATED();
    return profile;
  }

  /**
   * Applies the change and, only if something actually changed, emits
   * `user.profile_updated` with the full current values in the same
   * transaction. The row lock orders concurrent updates, so their events'
   * `occurredAt` follow the order of the changes (consumers keep the newest).
   */
  async update(
    auth: AuthUser,
    dto: UpdateProfileDto,
    correlationId: string,
  ): Promise<UserProfile> {
    return this.dataSource.transaction(async (tx) => {
      await assertLiveSession(tx, auth);
      const [current]: Array<{
        display_name: string;
        locale: Locale;
        bio: string | null;
      }> = await tx.query(
        `SELECT display_name, locale, bio FROM users
          WHERE id = $1 AND deleted_at IS NULL
          FOR UPDATE`,
        [auth.userId],
      );
      if (!current) throw UNAUTHENTICATED(); // deleted meanwhile

      const displayName = dto.displayName ?? current.display_name;
      const locale = dto.locale ?? current.locale;
      // An empty bio removes it.
      const bio = dto.bio === undefined ? current.bio : dto.bio || null;
      if (
        displayName !== current.display_name ||
        locale !== current.locale ||
        bio !== current.bio
      ) {
        await tx.query(
          `UPDATE users
              SET display_name = $2, locale = $3, bio = $4, updated_at = now()
            WHERE id = $1`,
          [auth.userId, displayName, locale, bio],
        );
        await announceProfile(
          tx,
          auth.userId,
          this.photosBaseUrl,
          correlationId,
        );
      }
      return loadProfile(tx, auth.userId, this.photosBaseUrl);
    });
  }

  /**
   * A new verification link (replacing older ones). Nothing is sent for an
   * already verified email, or within the cooldown after the last link.
   */
  async sendVerificationEmail(auth: AuthUser): Promise<void> {
    const found = await this.dataSource.transaction(async (tx) => {
      await assertLiveSession(tx, auth);
      const [user]: Array<{ verified: boolean }> = await tx.query(
        `SELECT email_verified_at IS NOT NULL AS verified FROM users
          WHERE id = $1 AND deleted_at IS NULL`,
        [auth.userId],
      );
      if (!user) throw UNAUTHENTICATED();
      if (user.verified) return null;
      const token = await issueEmailToken(tx, auth.userId, 'VERIFY_EMAIL');
      const to = await findRecipient(tx, auth.userId);
      return token && to ? { token, to } : null;
    });
    if (found) {
      this.mailer.later('a verification email', () =>
        this.mailer.sendVerification(found.to, found.token),
      );
    }
  }

  /**
   * Needs the current password (accounts without one use a reset link).
   * Signs out every other session, keeps this one, and sends a notice.
   */
  async changePassword(auth: AuthUser, dto: ChangePasswordDto): Promise<void> {
    await assertLiveSession(this.dataSource.manager, auth);
    const [user]: Array<{ password_hash: string | null }> =
      await this.dataSource.query(
        `SELECT password_hash FROM users WHERE id = $1 AND deleted_at IS NULL`,
        [auth.userId],
      );
    if (!user) throw UNAUTHENTICATED();
    if (user.password_hash === null) {
      throw new IdentityError(
        'PASSWORD_NOT_SET',
        'This account has no password yet',
      );
    }
    if (!(await this.hasher.verify(user.password_hash, dto.currentPassword))) {
      throw new IdentityError('INVALID_CREDENTIALS', 'Wrong password');
    }

    const passwordHash = await this.hasher.hash(dto.newPassword);
    const to = await this.dataSource.transaction(async (tx) => {
      const locked: unknown[] = await tx.query(
        `SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [auth.userId],
      );
      if (locked.length === 0) throw UNAUTHENTICATED(); // deleted meanwhile
      await tx.query(
        `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`,
        [auth.userId, passwordHash],
      );
      await tx.query(
        `UPDATE refresh_tokens SET revoked_at = now()
          WHERE user_id = $1 AND family_id <> $2 AND revoked_at IS NULL`,
        [auth.userId, auth.sessionId],
      );
      return findRecipient(tx, auth.userId);
    });
    if (to) {
      this.mailer.later('a password-changed notice', () =>
        this.mailer.sendPasswordChanged(to, 'changed'),
      );
    }
  }

  /** Everything Identity holds about the user, minus secrets (hashes, tokens). */
  async export(auth: AuthUser): Promise<IdentityDataExport> {
    const db = this.dataSource.manager;
    await assertLiveSession(db, auth);
    const [user]: Array<{
      id: string;
      email: string;
      display_name: string;
      locale: Locale;
      email_verified_at: Date | null;
      created_at: Date;
      updated_at: Date;
      photo_key: string | null;
      bio: string | null;
    }> = await db.query(
      `SELECT id, email, display_name, locale, email_verified_at, created_at,
              updated_at, photo_key, bio
         FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [auth.userId],
    );
    if (!user) throw UNAUTHENTICATED();

    const identities: Array<{ provider: OAuthProvider; created_at: Date }> =
      await db.query(
        `SELECT provider, created_at FROM oauth_identities
          WHERE user_id = $1 ORDER BY created_at`,
        [auth.userId],
      );
    const [check]: Array<{ status: string; verified_at: Date | null }> =
      await db.query(
        `SELECT status, verified_at FROM id_verifications WHERE user_id = $1`,
        [auth.userId],
      );
    const suspensions = await listSuspensions(db, auth.userId);
    // One entry per sign-in session (token family), not per rotated token.
    const sessions: Array<{ created_at: Date; expires_at: Date }> =
      await db.query(
        `SELECT min(created_at) AS created_at, max(expires_at) AS expires_at
           FROM refresh_tokens WHERE user_id = $1
          GROUP BY family_id ORDER BY 1`,
        [auth.userId],
      );

    return {
      exportedAt: new Date().toISOString(),
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        locale: user.locale,
        emailVerifiedAt: user.email_verified_at?.toISOString() ?? null,
        createdAt: user.created_at.toISOString(),
        updatedAt: user.updated_at.toISOString(),
        photo: user.photo_key
          ? profilePhotoUrls(this.photosBaseUrl, user.photo_key)
          : null,
        bio: user.bio,
      },
      oauthIdentities: identities.map((i) => ({
        provider: i.provider,
        linkedAt: i.created_at.toISOString(),
      })),
      sessions: sessions.map((s) => ({
        createdAt: s.created_at.toISOString(),
        expiresAt: s.expires_at.toISOString(),
      })),
      idVerification: {
        status: idVerificationStatus(check?.status ?? null),
        verifiedAt: check?.verified_at?.toISOString() ?? null,
      },
      suspensions,
    };
  }

  /**
   * GDPR erasure for Identity's own data, then `user.deletion_requested` for
   * every other service, all in one transaction.
   */
  async delete(
    auth: AuthUser,
    dto: DeleteAccountDto,
    correlationId: string,
  ): Promise<void> {
    await this.reauthenticate(auth, dto);

    await this.dataSource.transaction(async (tx) => {
      const locked: unknown[] = await tx.query(
        `SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [auth.userId],
      );
      if (locked.length === 0) throw UNAUTHENTICATED(); // deleted concurrently

      // The photo and any waiting upload go, their files listed for deletion.
      await removeUserPhotos(tx, auth.userId);
      // The row stays (financial/legal records elsewhere may reference the id);
      // everything that identifies the person goes.
      await tx.query(
        `UPDATE users
            SET email = $2, display_name = NULL, password_hash = NULL, bio = NULL,
                email_verified_at = NULL, updated_at = now(), deleted_at = now()
          WHERE id = $1`,
        [auth.userId, anonymisedEmail(auth.userId)],
      );
      await tx.query(`DELETE FROM oauth_identities WHERE user_id = $1`, [
        auth.userId,
      ]);
      await tx.query(`DELETE FROM refresh_tokens WHERE user_id = $1`, [
        auth.userId,
      ]);
      await tx.query(`DELETE FROM email_tokens WHERE user_id = $1`, [
        auth.userId,
      ]);
      // The ID check: Stripe holds the document until its session is
      // redacted; the sweeper asks Stripe until it's done (ADR-0032).
      await tx.query(
        `INSERT INTO id_verification_redactions (session_id)
         SELECT session_id FROM id_verifications WHERE user_id = $1
         ON CONFLICT DO NOTHING`,
        [auth.userId],
      );
      await tx.query(`DELETE FROM id_verifications WHERE user_id = $1`, [
        auth.userId,
      ]);
      // Suspensions' notes describe the person; the admin audit trail keeps
      // only that an action was taken on this id (ADR-0031).
      await tx.query(`DELETE FROM suspensions WHERE user_id = $1`, [
        auth.userId,
      ]);
      await redactUserEvents(tx, auth.userId);

      await addToOutbox(
        tx,
        createEnvelope(
          UserDeletionRequestedV1,
          { userId: auth.userId },
          { correlationId },
        ),
      );
    });
    await this.photoQueue.cleanup();
  }

  /**
   * Password accounts: the current password. Password-less (OAuth-only)
   * accounts: a sign-in within REAUTH_MAX_AGE_MS. Either way the access
   * token's session must still be live (not logged out or revoked).
   */
  private async reauthenticate(
    auth: AuthUser,
    dto: DeleteAccountDto,
  ): Promise<void> {
    const [row]: Array<{
      password_hash: string | null;
      signed_in_at: Date | null;
      live: boolean | null;
    }> = await this.dataSource.query(
      `SELECT u.password_hash,
              (SELECT min(created_at) FROM refresh_tokens
                WHERE family_id = $2 AND user_id = u.id) AS signed_in_at,
              (SELECT bool_or(revoked_at IS NULL AND rotated_at IS NULL AND expires_at > now())
                 FROM refresh_tokens
                WHERE family_id = $2 AND user_id = u.id) AS live
         FROM users u
        WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [auth.userId, auth.sessionId],
    );
    if (!row || !row.live) throw UNAUTHENTICATED();

    if (row.password_hash !== null) {
      if (dto.password === undefined) {
        throw new IdentityError(
          'REAUTHENTICATION_REQUIRED',
          'Enter your password to delete your account',
        );
      }
      if (!(await this.hasher.verify(row.password_hash, dto.password))) {
        throw new IdentityError('INVALID_CREDENTIALS', 'Wrong password');
      }
      return;
    }

    const signedInAt = row.signed_in_at?.getTime() ?? 0;
    if (Date.now() - signedInAt > REAUTH_MAX_AGE_MS) {
      throw new IdentityError(
        'REAUTHENTICATION_REQUIRED',
        'Sign in again to delete your account',
      );
    }
  }
}

/**
 * Published outbox rows are kept for a week (see @borrowbox/outbox), so the
 * `user.registered` (email, name) and `user.profile_updated` (name, photo, bio)
 * envelopes would otherwise keep personal data after erasure until then.
 * Replace it with the anonymised values; the contract shapes stay valid.
 */
async function redactUserEvents(
  tx: EntityManager,
  userId: string,
): Promise<void> {
  await tx.query(
    `UPDATE outbox
        SET envelope = jsonb_set(
              jsonb_set(envelope, '{payload,email}', to_jsonb($2::text)),
              '{payload,displayName}', to_jsonb($3::text))
      WHERE routing_key = $4
        AND envelope->'payload'->>'userId' = $1`,
    [
      userId,
      anonymisedEmail(userId),
      ANONYMISED_DISPLAY_NAME,
      UserRegisteredV1.routingKey,
    ],
  );
  await tx.query(
    `UPDATE outbox
        SET envelope = jsonb_set(jsonb_set(
              jsonb_set(envelope, '{payload,displayName}', to_jsonb($2::text)),
              '{payload,photo}', 'null'::jsonb),
              '{payload,bio}', 'null'::jsonb)
      WHERE routing_key = $3
        AND envelope->'payload'->>'userId' = $1`,
    [userId, ANONYMISED_DISPLAY_NAME, UserProfileUpdatedV1.routingKey],
  );
}
