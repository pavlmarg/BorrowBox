import Stripe from 'stripe';
import {
  STRIPE_HTTP_ATTEMPTS,
  STRIPE_HTTP_TIMEOUT_MS,
} from '@borrowbox/contracts';

export const ID_VERIFICATION_API = Symbol('ID_VERIFICATION_API');

/**
 * Stripe's word for where a check stands. `requires_input` is also a new
 * session's state: `submitted` tells a failed attempt from a fresh one.
 */
export interface VerificationState {
  id: string;
  status: 'requires_input' | 'processing' | 'verified' | 'canceled';
  /** Stripe has looked at something and wants another try. */
  failed: boolean;
}

/** A webhook, verified, reduced to what identifies it (never the payload). */
export interface VerifiedIdentityEvent {
  type: string;
  objectId: string | null;
}

/**
 * The few Stripe Identity operations Identity uses (ADR-0032). Business
 * code depends on this, never on the SDK, so tests run against a fake and
 * Stripe's objects (which can hold the person's details) never travel
 * further than this file.
 */
export interface IdVerificationApi {
  createSession(input: {
    userId: string;
    returnUrl: string;
    idempotencyKey: string;
  }): Promise<{ id: string; url: string }>;
  retrieveSession(sessionId: string): Promise<VerificationState>;
  /**
   * Asks Stripe to delete what it collected (it finishes within days).
   * Resolves once Stripe accepted, or the session is already gone; Stripe
   * refuses while a check is being processed, so the sweeper tries again.
   */
  redactSession(sessionId: string): Promise<void>;
  /** @throws IdWebhookSignatureError */
  verifyWebhook(payload: string, signature: string): VerifiedIdentityEvent;
}

export class IdWebhookSignatureError extends Error {
  constructor() {
    super('Invalid webhook signature');
    this.name = 'IdWebhookSignatureError';
  }
}

/** Stripe didn't answer, or refused; only the class and code may be logged. */
export class IdVerificationCallError extends Error {
  constructor(
    readonly unavailable: boolean,
    detail: string,
  ) {
    super(`Stripe Identity call failed: ${detail}`);
    this.name = 'IdVerificationCallError';
  }
}

/** The SDK behind `IdVerificationApi`: test mode, pinned API version. */
export class SdkIdVerificationApi implements IdVerificationApi {
  private readonly stripe: Stripe;

  constructor(
    secretKey: string,
    private readonly webhookSecret: string,
  ) {
    this.stripe = new Stripe(secretKey, {
      apiVersion: '2026-10-28.endive',
      timeout: STRIPE_HTTP_TIMEOUT_MS,
      maxNetworkRetries: STRIPE_HTTP_ATTEMPTS - 1,
      typescript: true,
    });
  }

  async createSession(input: {
    userId: string;
    returnUrl: string;
    idempotencyKey: string;
  }): Promise<{ id: string; url: string }> {
    const session = await call(() =>
      this.stripe.identity.verificationSessions.create(
        {
          type: 'document',
          // Our id only; Stripe asks the person for everything else.
          metadata: { userId: input.userId },
          options: { document: { require_matching_selfie: true } },
          return_url: input.returnUrl,
        },
        { idempotencyKey: input.idempotencyKey },
      ),
    );
    if (!session.url) {
      throw new IdVerificationCallError(false, 'no url');
    }
    return { id: session.id, url: session.url };
  }

  async retrieveSession(sessionId: string): Promise<VerificationState> {
    const session = await call(() =>
      this.stripe.identity.verificationSessions.retrieve(sessionId),
    );
    const known = ['requires_input', 'processing', 'verified', 'canceled'];
    return {
      id: session.id,
      // A status this API version doesn't know yet: still being looked at.
      status: (known.includes(session.status)
        ? session.status
        : 'processing') as VerificationState['status'],
      failed: session.last_error != null,
    };
  }

  async redactSession(sessionId: string): Promise<void> {
    try {
      await this.stripe.identity.verificationSessions.redact(sessionId);
    } catch (err) {
      if (
        err instanceof Stripe.errors.StripeInvalidRequestError &&
        err.code === 'resource_missing'
      ) {
        return;
      }
      throw toCallError(err);
    }
  }

  verifyWebhook(payload: string, signature: string): VerifiedIdentityEvent {
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(
        payload,
        signature,
        this.webhookSecret,
      );
    } catch {
      throw new IdWebhookSignatureError();
    }
    const object = (event as { data?: { object?: { id?: unknown } } }).data
      ?.object;
    return {
      type: event.type,
      objectId: typeof object?.id === 'string' ? object.id : null,
    };
  }
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw toCallError(err);
  }
}

function toCallError(err: unknown): unknown {
  if (!(err instanceof Stripe.errors.StripeError)) return err;
  const unavailable =
    err instanceof Stripe.errors.StripeConnectionError ||
    err instanceof Stripe.errors.StripeAPIError ||
    err instanceof Stripe.errors.StripeRateLimitError;
  const detail = [
    err.type,
    err.code && `code=${err.code}`,
    err.statusCode && `status=${err.statusCode}`,
    err.requestId && `request=${err.requestId}`,
  ]
    .filter(Boolean)
    .join(' ');
  return new IdVerificationCallError(unavailable, detail);
}
