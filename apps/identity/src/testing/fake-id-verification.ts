// Test-only: plays Stripe Identity (ADR-0032) without the network.
import {
  IdWebhookSignatureError,
  type IdVerificationApi,
  type VerificationState,
  type VerifiedIdentityEvent,
} from '../app/verification/id-verification-api';

/**
 * Sessions live in memory; a webhook is "signed" when its signature is
 * `valid`, and its payload is `{ type, objectId }` as JSON.
 */
export class FakeIdVerification implements IdVerificationApi {
  readonly sessions = new Map<string, VerificationState>();
  readonly redacted: string[] = [];
  /** Sessions Stripe refuses to redact for now (still processing). */
  readonly busy = new Set<string>();
  private next = 0;

  async createSession(input: {
    userId: string;
    returnUrl: string;
  }): Promise<{ id: string; url: string }> {
    const id = `vs_test_${++this.next}`;
    this.sessions.set(id, { id, status: 'requires_input', failed: false });
    return { id, url: `https://verify.stripe.test/${id}?u=${input.userId}` };
  }

  async retrieveSession(sessionId: string): Promise<VerificationState> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('no such session');
    return { ...session };
  }

  async redactSession(sessionId: string): Promise<void> {
    if (this.busy.has(sessionId)) throw new Error('session is processing');
    this.redacted.push(sessionId);
  }

  verifyWebhook(payload: string, signature: string): VerifiedIdentityEvent {
    if (signature !== 'valid') throw new IdWebhookSignatureError();
    return JSON.parse(payload) as VerifiedIdentityEvent;
  }

  /** What Stripe would decide, before its webhook arrives. */
  set(sessionId: string, status: VerificationState['status'], failed = false) {
    this.sessions.set(sessionId, { id: sessionId, status, failed });
  }

  webhook(sessionId: string, type = 'identity.verification_session.verified') {
    return {
      payload: JSON.stringify({ type, objectId: sessionId }),
      signature: 'valid',
    };
  }
}
