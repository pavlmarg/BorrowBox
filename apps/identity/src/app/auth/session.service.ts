import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EntityManager } from 'typeorm';
import type { AccessTokenSigner } from '@borrowbox/auth';
import type { AuthSession, UserRole } from '@borrowbox/contracts';
import type { IdentityConfig } from '../config';
import { assertNotSuspended } from '../users/suspensions';
import { loadProfile } from '../users/user-profile';
import {
  REFRESH_TOKEN_TTL_MS,
  generateRefreshToken,
  hashRefreshToken,
} from './refresh-token';

export const ACCESS_TOKEN_SIGNER = Symbol('ACCESS_TOKEN_SIGNER');

/**
 * Issues access + refresh tokens. Always called inside the caller's
 * transaction. A suspended account gets none (ADR-0031): its sessions were
 * revoked when it was suspended, and signing in again is refused here.
 */
@Injectable()
export class SessionService {
  private readonly photosBaseUrl: string;

  constructor(
    @Inject(ACCESS_TOKEN_SIGNER) private readonly signer: AccessTokenSigner,
    config: ConfigService<IdentityConfig, true>,
  ) {
    this.photosBaseUrl = config.get('PHOTOS_BASE_URL', { infer: true });
  }

  /**
   * A new sign-in: new token family, expiring 30 days from now. Also deletes
   * the user's finished families (expired, or revoked by logout or reuse
   * detection), so refresh_tokens doesn't grow with every rotation forever.
   * A token from a deleted family is simply unknown: still rejected.
   */
  async start(tx: EntityManager, userId: string, now = new Date()) {
    await tx.query(
      `DELETE FROM refresh_tokens
        WHERE user_id = $1
          AND family_id IN (
            SELECT family_id FROM refresh_tokens
             WHERE user_id = $1
             GROUP BY family_id
            HAVING bool_and(revoked_at IS NOT NULL OR expires_at <= $2)
          )`,
      [userId, now],
    );
    return this.issue(
      tx,
      userId,
      randomUUID(),
      new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
      now,
    );
  }

  /** The next token of an existing family; keeps the family's original expiry. */
  async issue(
    tx: EntityManager,
    userId: string,
    familyId: string,
    familyExpiresAt: Date,
    now = new Date(),
  ): Promise<AuthSession> {
    await assertNotSuspended(tx, userId);
    const refreshToken = generateRefreshToken();
    await tx.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, familyId, hashRefreshToken(refreshToken), now, familyExpiresAt],
    );
    // The family is the sign-in session; `sid` lets Identity check when it
    // started (re-auth), and `auth_time` (its first token) lets services
    // require a recent sign-in for admin actions (ADR-0031).
    const [session]: Array<{ role: UserRole; signed_in_at: Date }> =
      await tx.query(
        `SELECT u.role,
                (SELECT min(created_at) FROM refresh_tokens
                  WHERE family_id = $2 AND user_id = u.id) AS signed_in_at
           FROM users u WHERE u.id = $1`,
        [userId, familyId],
      );
    const access = await this.signer.sign(
      {
        userId,
        sessionId: familyId,
        role: session.role,
        authTime: session.signed_in_at,
      },
      now,
    );
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken,
      refreshTokenExpiresAt: familyExpiresAt.toISOString(),
      user: await loadProfile(tx, userId, this.photosBaseUrl),
    };
  }
}
