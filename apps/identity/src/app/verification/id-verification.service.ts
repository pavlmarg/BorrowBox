import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import type { AuthUser } from '@borrowbox/auth';
import {
  createEnvelope,
  UserVerifiedV1,
  type IdVerificationStart,
} from '@borrowbox/contracts';
import { addToOutbox } from '@borrowbox/outbox';
import { DATA_SOURCE } from '@borrowbox/service-kit';
import type { IdentityConfig } from '../config';
import { IdentityError } from '../rpc/rpc-errors';
import { assertLiveSession } from '../users/live-session';
import {
  ID_VERIFICATION_API,
  IdVerificationCallError,
  IdWebhookSignatureError,
  type IdVerificationApi,
  type VerificationState,
} from './id-verification-api';

type StoredStatus = 'PENDING' | 'REQUIRES_INPUT' | 'VERIFIED' | 'CANCELED';

const UNAVAILABLE = () =>
  new IdentityError(
    'PROVIDER_UNAVAILABLE',
    'ID checks are unavailable right now; try again later',
  );

/**
 * The ID check with Stripe Identity (ADR-0032). Stripe shows the person
 * its own pages (document and selfie) and keeps what it collects; Identity
 * keeps the session id and the outcome only, and announces `user.verified`
 * once. Without `STRIPE_IDENTITY_SECRET_KEY` the check is switched off
 * (`PROVIDER_UNAVAILABLE`).
 */
@Injectable()
export class IdVerificationService {
  private readonly logger = new Logger('IdVerification');
  private readonly returnUrl: string;

  constructor(
    @Inject(DATA_SOURCE) private readonly dataSource: DataSource,
    @Inject(ID_VERIFICATION_API)
    private readonly api: IdVerificationApi | null,
    config: ConfigService<IdentityConfig, true>,
  ) {
    this.returnUrl = `${config.get('WEB_BASE_URL', { infer: true })}/settings#verification`;
  }

  /**
   * Starts a check and returns Stripe's page for it. Needs a verified email
   * (each check costs money); refused once verified. A new start replaces
   * an unfinished one.
   */
  async start(auth: AuthUser): Promise<IdVerificationStart> {
    const api = this.api;
    if (!api) throw UNAVAILABLE();
    const db = this.dataSource.manager;
    await assertLiveSession(db, auth);
    const [user]: Array<{ verified: boolean; status: string | null }> =
      await db.query(
        `SELECT u.email_verified_at IS NOT NULL AS verified,
                (SELECT status FROM id_verifications WHERE user_id = u.id) AS status
           FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL`,
        [auth.userId],
      );
    if (!user) {
      throw new IdentityError('UNAUTHENTICATED', 'Authentication required');
    }
    if (user.status === 'VERIFIED') {
      throw new IdentityError('INVALID_STATE', 'Your ID is already verified');
    }
    if (!user.verified) {
      throw new IdentityError(
        'INVALID_STATE',
        'Verify your email before checking your ID',
      );
    }
    const session = await this.stripe(() =>
      api.createSession({
        userId: auth.userId,
        returnUrl: this.returnUrl,
        idempotencyKey: randomUUID(),
      }),
    );
    await this.dataSource.transaction(async (tx) => {
      // The previous unfinished session is left to expire at Stripe; its
      // data goes when the account is erased only if it's still ours, so
      // queue it for redaction now.
      await tx.query(
        `INSERT INTO id_verification_redactions (session_id)
         SELECT session_id FROM id_verifications
          WHERE user_id = $1 AND session_id <> $2
         ON CONFLICT DO NOTHING`,
        [auth.userId, session.id],
      );
      await tx.query(
        `INSERT INTO id_verifications (user_id, session_id, status)
         VALUES ($1, $2, 'PENDING')
         ON CONFLICT (user_id) DO UPDATE
           SET session_id = EXCLUDED.session_id, status = 'PENDING',
               updated_at = now()
           WHERE id_verifications.status <> 'VERIFIED'`,
        [auth.userId, session.id],
      );
    });
    return { url: session.url };
  }

  /**
   * A Stripe Identity webhook: the signature is checked against the exact
   * body, then the session's current state is fetched from Stripe (events
   * can arrive late or twice) and stored. Unknown sessions are ignored.
   */
  async receiveWebhook(
    payload: string,
    signature: string,
    correlationId: string,
  ): Promise<void> {
    const api = this.api;
    if (!api) throw UNAVAILABLE();
    let event;
    try {
      event = api.verifyWebhook(payload, signature);
    } catch (err) {
      if (err instanceof IdWebhookSignatureError) {
        throw new IdentityError('INVALID_SIGNATURE', 'Invalid signature');
      }
      throw err;
    }
    if (
      !event.type.startsWith('identity.verification_session.') ||
      !event.objectId
    ) {
      return;
    }
    const sessionId = event.objectId;
    const known: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM id_verifications WHERE session_id = $1`,
      [sessionId],
    );
    if (known.length === 0) return;
    const state = await this.stripe(() => api.retrieveSession(sessionId));
    await this.dataSource.transaction((tx) =>
      this.save(tx, state, correlationId),
    );
  }

  /** Stores Stripe's state; the first `verified` writes `user.verified`. */
  private async save(
    tx: EntityManager,
    state: VerificationState,
    correlationId: string,
  ): Promise<void> {
    const status = storedStatus(state);
    const [row]: Array<{ user_id: string; status: StoredStatus }> =
      await tx.query(
        `SELECT user_id, status FROM id_verifications
          WHERE session_id = $1 FOR UPDATE`,
        [state.id],
      );
    if (!row || row.status === 'VERIFIED' || row.status === status) return;
    await tx.query(
      `UPDATE id_verifications
          SET status = $2, updated_at = now(),
              verified_at = CASE WHEN $2 = 'VERIFIED' THEN now() END
        WHERE session_id = $1`,
      [state.id, status],
    );
    if (status === 'VERIFIED') {
      await addToOutbox(
        tx,
        createEnvelope(
          UserVerifiedV1,
          { userId: row.user_id },
          { correlationId },
        ),
      );
      this.logger.log(`ID verified for account ${row.user_id}`);
    }
  }

  private async stripe<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof IdVerificationCallError) {
        this.logger.error(err.message);
        if (err.unavailable) throw UNAVAILABLE();
        throw new IdentityError('INTERNAL', 'Something went wrong');
      }
      throw err;
    }
  }
}

function storedStatus(state: VerificationState): StoredStatus {
  switch (state.status) {
    case 'verified':
      return 'VERIFIED';
    case 'canceled':
      return 'CANCELED';
    case 'requires_input':
      // A fresh session also waits for input; only a failed attempt counts.
      return state.failed ? 'REQUIRES_INPUT' : 'PENDING';
    default:
      return 'PENDING';
  }
}
