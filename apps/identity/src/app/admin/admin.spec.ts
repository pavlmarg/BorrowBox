import type { ConfigService } from '@nestjs/config';
import { createAccessTokenVerifier } from '@borrowbox/auth';
import {
  IdentityRpc,
  type AdminUserView,
  type AuthSession,
  type RpcErrorBody,
} from '@borrowbox/contracts';
import {
  startPostgres,
  startRabbitMq,
  startRedis,
  type TestPostgres,
  type TestRabbitMq,
  type TestRedis,
} from '@borrowbox/testing';
import { FakeIdVerification } from '../../testing/fake-id-verification';
import {
  startIdentity,
  type IdentityHarness,
} from '../../testing/identity-harness';
import { ID_VERIFICATION_API } from '../verification/id-verification-api';
import { IdVerificationRedactor } from '../verification/id-verification-redactor';
import { makeAdmin, removeAdmin } from './admin-tasks';

/**
 * The admin role, suspensions (ADR-0031) and ID checks (ADR-0032) over the
 * real TCP transport, with Stripe Identity faked.
 */
describe('Identity admin and ID checks (integration)', () => {
  let pg: TestPostgres;
  let rabbit: TestRabbitMq;
  let redis: TestRedis;
  let identity: IdentityHarness;
  const stripe = new FakeIdVerification();
  const savedEnv = { ...process.env };
  const config = {} as ConfigService;

  beforeAll(async () => {
    [pg, rabbit, redis] = await Promise.all([
      startPostgres(),
      startRabbitMq(),
      startRedis(),
    ]);
    identity = await startIdentity({
      databaseUrl: pg.urlFor('identity'),
      rabbitmqUrl: rabbit.url,
      redisUrl: redis.url,
      overrides: [{ token: ID_VERIFICATION_API, value: stripe }],
    });
  });

  afterAll(async () => {
    await identity?.close();
    process.env = savedEnv;
    await Promise.all([pg?.stop(), rabbit?.stop(), redis?.stop()]);
  });

  const PASSWORD = 'correct horse 42';
  let n = 0;
  const signUp = async (): Promise<AuthSession & { email: string }> => {
    const email = `admin-spec${++n}@example.com`;
    const session: AuthSession = await identity.send(IdentityRpc.register, {
      email,
      password: PASSWORD,
      displayName: `Person ${n}`,
    });
    return { ...session, email };
  };
  const login = (email: string): Promise<AuthSession> =>
    identity.send(IdentityRpc.login, { email, password: PASSWORD });
  const failure = (p: Promise<unknown>) =>
    p.then(
      () => {
        throw new Error('expected the call to fail');
      },
      (err: RpcErrorBody) => err.code,
    );
  const events = async (userId: string, routingKey: string) =>
    (
      (await identity.dataSource.query(
        `SELECT envelope FROM outbox
          WHERE routing_key = $1 AND envelope->'payload'->>'userId' = $2
          ORDER BY id`,
        [routingKey, userId],
      )) as Array<{ envelope: { payload: Record<string, unknown> } }>
    ).map((r) => r.envelope.payload);

  async function anAdmin(): Promise<AuthSession> {
    const person = await signUp();
    await makeAdmin(identity.dataSource, config, ['--email', person.email]);
    return login(person.email);
  }

  describe('roles', () => {
    it('makes an admin by command; the token and profile carry the role', async () => {
      const person = await signUp();
      expect(person.user.role).toBe('USER');
      await expect(
        makeAdmin(identity.dataSource, config, ['--email', person.email]),
      ).resolves.toMatch(/is now ADMIN/);
      const session = await login(person.email);
      expect(session.user.role).toBe('ADMIN');
      const verifier = await createAccessTokenVerifier({
        publicKeyPem: identity.keys.publicKeyPem,
        keyId: identity.keys.keyId,
      });
      const claims = await verifier.verify(session.accessToken);
      expect(claims.role).toBe('ADMIN');
      expect(Date.now() - claims.authTime.getTime()).toBeLessThan(60_000);

      // A refresh keeps the original sign-in time.
      const refreshed: AuthSession = await identity.send(IdentityRpc.refresh, {
        refreshToken: session.refreshToken,
      });
      expect((await verifier.verify(refreshed.accessToken)).authTime).toEqual(
        claims.authTime,
      );

      // Removing the role signs them out.
      await removeAdmin(identity.dataSource, config, ['--email', person.email]);
      expect(
        await failure(
          identity.send(IdentityRpc.refresh, {
            refreshToken: refreshed.refreshToken,
          }),
        ),
      ).toBe('INVALID_REFRESH_TOKEN');
      expect((await login(person.email)).user.role).toBe('USER');
    });

    it('refuses unknown emails without echoing them', async () => {
      await expect(
        makeAdmin(identity.dataSource, config, ['--email', 'nobody@x.test']),
      ).rejects.toThrow('No live account has that email');
    });

    it('keeps ordinary users out of the admin calls', async () => {
      const person = await signUp();
      expect(
        await failure(
          identity.send(
            IdentityRpc.adminFindUser,
            { email: person.email },
            { accessToken: person.accessToken },
          ),
        ),
      ).toBe('FORBIDDEN');
    });
  });

  describe('suspensions', () => {
    it('suspends: signs out, refuses sign-in, announces; lifting reverses it', async () => {
      const admin = await anAdmin();
      const person = await signUp();
      const as = { accessToken: admin.accessToken };

      const found: AdminUserView = await identity.send(
        IdentityRpc.adminFindUser,
        { email: person.email.toUpperCase() },
        as,
      );
      expect(found).toMatchObject({ id: person.user.id, suspension: null });

      const until = new Date(Date.now() + 7 * 86_400_000).toISOString();
      const suspended: AdminUserView = await identity.send(
        IdentityRpc.adminSuspend,
        {
          userId: person.user.id,
          reason: 'SPAM',
          note: 'Sent the same advert to many people.',
          until,
        },
        as,
      );
      expect(suspended.suspension).toMatchObject({ reason: 'SPAM', until });
      expect(
        await failure(
          identity.send(IdentityRpc.refresh, {
            refreshToken: person.refreshToken,
          }),
        ),
      ).toBe('INVALID_REFRESH_TOKEN');
      expect(await failure(login(person.email))).toBe('ACCOUNT_SUSPENDED');
      expect(await events(person.user.id, 'user.suspended.v1')).toEqual([
        { userId: person.user.id, until },
      ]);

      await identity.send(
        IdentityRpc.adminUnsuspend,
        { userId: person.user.id, note: 'Appeal accepted after a chat.' },
        as,
      );
      await expect(login(person.email)).resolves.toBeDefined();
      expect(await events(person.user.id, 'user.unsuspended.v1')).toEqual([
        { userId: person.user.id },
      ]);
      const actions = await identity.dataSource.query(
        `SELECT action FROM admin_actions WHERE target_id = $1 ORDER BY created_at`,
        [person.user.id],
      );
      expect(actions.map((a: { action: string }) => a.action)).toEqual([
        'SUSPEND',
        'UNSUSPEND',
      ]);

      // Lifting again is a no-op: no second event.
      await identity.send(
        IdentityRpc.adminUnsuspend,
        { userId: person.user.id, note: 'Nothing to lift any more.' },
        as,
      );
      expect(await events(person.user.id, 'user.unsuspended.v1')).toHaveLength(
        1,
      );
    });

    it('refuses short notes, past ends and suspending admins', async () => {
      const admin = await anAdmin();
      const other = await anAdmin();
      const person = await signUp();
      const as = { accessToken: admin.accessToken };
      const suspend = (data: Record<string, unknown>) =>
        failure(
          identity.send(
            IdentityRpc.adminSuspend,
            {
              userId: person.user.id,
              reason: 'OTHER',
              note: 'A long enough note.',
              ...data,
            },
            as,
          ),
        );
      expect(await suspend({ note: 'short' })).toBe('VALIDATION_FAILED');
      expect(await suspend({ until: '2020-01-01T00:00:00.000Z' })).toBe(
        'VALIDATION_FAILED',
      );
      expect(await suspend({ userId: other.user.id })).toBe('FORBIDDEN');
    });

    it('lists suspensions in the export and forgets them on erasure', async () => {
      const admin = await anAdmin();
      const person = await signUp();
      await identity.send(
        IdentityRpc.adminSuspend,
        {
          userId: person.user.id,
          reason: 'ABUSE',
          note: 'Insulted a lender in chat.',
          until: new Date(Date.now() + 1000).toISOString(),
        },
        { accessToken: admin.accessToken },
      );
      await new Promise((r) => setTimeout(r, 1100));
      // The suspension ran out: signing in works again, no event needed.
      const back = await login(person.email);
      const exported = await identity.send(
        IdentityRpc.exportMe,
        {},
        { accessToken: back.accessToken },
      );
      expect(exported.suspensions).toEqual([
        expect.objectContaining({ reason: 'ABUSE', liftedAt: null }),
      ]);
      await identity.send(
        IdentityRpc.deleteMe,
        { password: PASSWORD },
        { accessToken: back.accessToken },
      );
      const left = await identity.dataSource.query(
        `SELECT 1 FROM suspensions WHERE user_id = $1`,
        [person.user.id],
      );
      expect(left).toHaveLength(0);
    });
  });

  describe('ID checks', () => {
    async function verifiedEmail(): Promise<AuthSession> {
      const person = await signUp();
      await identity.dataSource.query(
        `UPDATE users SET email_verified_at = now() WHERE id = $1`,
        [person.user.id],
      );
      return person;
    }

    it('needs a verified email', async () => {
      const person = await signUp();
      expect(
        await failure(
          identity.send(
            IdentityRpc.startIdVerification,
            {},
            { accessToken: person.accessToken },
          ),
        ),
      ).toBe('INVALID_STATE');
    });

    it('starts, follows Stripe’s webhooks and announces user.verified once', async () => {
      const person = await verifiedEmail();
      const as = { accessToken: person.accessToken };
      const { url } = await identity.send(
        IdentityRpc.startIdVerification,
        {},
        as,
      );
      const sessionId = /vs_test_\d+/.exec(url)?.[0] as string;
      expect(
        (await identity.send(IdentityRpc.getMe, {}, as)).idVerification,
      ).toBe('PENDING');

      // A failed attempt.
      stripe.set(sessionId, 'requires_input', true);
      await identity.send(
        IdentityRpc.receiveIdentityWebhook,
        stripe.webhook(
          sessionId,
          'identity.verification_session.requires_input',
        ),
      );
      expect(
        (await identity.send(IdentityRpc.getMe, {}, as)).idVerification,
      ).toBe('REQUIRES_INPUT');

      stripe.set(sessionId, 'verified');
      await identity.send(
        IdentityRpc.receiveIdentityWebhook,
        stripe.webhook(sessionId),
      );
      // Delivered twice: still one event.
      await identity.send(
        IdentityRpc.receiveIdentityWebhook,
        stripe.webhook(sessionId),
      );
      expect(
        (await identity.send(IdentityRpc.getMe, {}, as)).idVerification,
      ).toBe('VERIFIED');
      expect(await events(person.user.id, 'user.verified.v1')).toEqual([
        { userId: person.user.id },
      ]);
      expect(
        await failure(identity.send(IdentityRpc.startIdVerification, {}, as)),
      ).toBe('INVALID_STATE');
    });

    it('refuses a bad signature and ignores sessions it doesn’t know', async () => {
      expect(
        await failure(
          identity.send(IdentityRpc.receiveIdentityWebhook, {
            payload: '{}',
            signature: 'forged',
          }),
        ),
      ).toBe('INVALID_SIGNATURE');
      await expect(
        identity.send(
          IdentityRpc.receiveIdentityWebhook,
          stripe.webhook('vs_unknown'),
        ),
      ).resolves.toBeUndefined();
    });

    it('redacts the check at Stripe after erasure, retrying while Stripe refuses', async () => {
      const person = await verifiedEmail();
      const as = { accessToken: person.accessToken };
      const { url } = await identity.send(
        IdentityRpc.startIdVerification,
        {},
        as,
      );
      const sessionId = /vs_test_\d+/.exec(url)?.[0] as string;
      await identity.send(IdentityRpc.deleteMe, { password: PASSWORD }, as);

      const redactor = identity.app.get(IdVerificationRedactor);
      stripe.busy.add(sessionId);
      await redactor.run();
      expect(stripe.redacted).not.toContain(sessionId);
      stripe.busy.delete(sessionId);
      await redactor.run();
      expect(stripe.redacted).toContain(sessionId);
      const queued = await identity.dataSource.query(
        `SELECT 1 FROM id_verification_redactions WHERE session_id = $1`,
        [sessionId],
      );
      expect(queued).toHaveLength(0);
    });
  });
});
