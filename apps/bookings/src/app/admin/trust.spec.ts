import { randomUUID } from 'node:crypto';
import {
  BookingsRpc,
  createEnvelope,
  ItemRemovedV1,
  MessagingRpc,
  UserSuspendedV1,
  UserUnsuspendedV1,
  UserVerifiedV1,
  type AdminCaseView,
  type AdminMessageReportsResponse,
  type AdminQueueCounts,
  type AdminReviewReportsResponse,
  type BookingReviewsView,
  type BookingView,
  type BookingsDataExport,
  type ConversationView,
  type ListMessagesResponse,
  type MessageView,
  type ReviewView,
  type RpcErrorBody,
  type TrustSignals,
  type UserReviewsResponse,
} from '@borrowbox/contracts';
import {
  startPostgres,
  startRabbitMq,
  startRedis,
  type TestPostgres,
  type TestRabbitMq,
  type TestRedis,
} from '@borrowbox/testing';
import {
  startBookings,
  type BookingsHarness,
} from '../../testing/bookings-harness';
import { ReviewSweeper } from '../reviews/review-sweeper';

const HOUR = 60 * 60 * 1000;
const at = (hours: number) =>
  new Date(Math.ceil(Date.now() / HOUR) * HOUR + hours * HOUR);

/**
 * Phase 6 in Bookings, through real RPC with Postgres and Redis: reviews
 * and their windows (ADR-0030), the ID check for high deposits (ADR-0032),
 * suspensions and removed items, and the admin area's decisions and
 * reports (ADR-0031).
 */
describe('Trust & admin (integration)', () => {
  let pg: TestPostgres;
  let rabbit: TestRabbitMq;
  let redis: TestRedis;
  let bookings: BookingsHarness;
  const savedEnv = { ...process.env };
  const admin = randomUUID();

  beforeAll(async () => {
    [pg, rabbit, redis] = await Promise.all([
      startPostgres(),
      startRabbitMq(),
      startRedis(),
    ]);
    bookings = await startBookings({
      databaseUrl: pg.urlFor('bookings'),
      rabbitmqUrl: rabbit.url,
      redisUrl: redis.url,
    });
  });

  afterAll(async () => {
    await bookings?.close();
    process.env = savedEnv;
    await Promise.all([pg?.stop(), rabbit?.stop(), redis?.stop()]);
  });

  const as = async (userId: string) => ({
    accessToken: await bookings.tokenFor(userId),
  });
  const asAdmin = async () => ({
    accessToken: await bookings.adminTokenFor(admin),
  });

  async function failure(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (err) {
      return (err as RpcErrorBody).code;
    }
    throw new Error('expected the call to fail');
  }

  async function request(
    renter: string,
    itemId: string,
    startHours = 1,
  ): Promise<BookingView> {
    const start = at(startHours);
    return bookings.send(
      BookingsRpc.request,
      {
        bookingId: randomUUID(),
        itemId,
        start: start.toISOString(),
        end: new Date(start.getTime() + 3 * HOUR).toISOString(),
      },
      await as(renter),
    );
  }

  /** A free item without deposit, booked and confirmed (nothing to pay). */
  async function confirmed() {
    const lender = await bookings.addUser({ name: 'Lena' });
    const renter = await bookings.addUser({ name: 'Rafael' });
    const item = await bookings.addItem(lender, {
      pricing: { free: true },
      depositCents: 0,
    });
    const requested = await request(renter, item.itemId);
    await bookings.send(
      BookingsRpc.accept,
      { bookingId: requested.id },
      await as(lender),
    );
    return { lender, renter, item, id: requested.id };
  }

  async function scan(
    id: string,
    shower: string,
    scanner: string,
    phase: 'PICKUP' | 'RETURN',
  ) {
    const { token } = await bookings.send(
      BookingsRpc.handoffToken,
      { bookingId: id, phase },
      await as(shower),
    );
    await bookings.send(
      BookingsRpc.handoffScan,
      { bookingId: id, token },
      await as(scanner),
    );
  }

  /** Picked up and returned; without a deposit it completes at once. */
  async function completed() {
    const booking = await confirmed();
    await scan(booking.id, booking.lender, booking.renter, 'PICKUP');
    await scan(booking.id, booking.renter, booking.lender, 'RETURN');
    return booking;
  }

  const status = async (userId: string, bookingId: string) =>
    (
      (await bookings.send(
        BookingsRpc.get,
        { bookingId },
        await as(userId),
      )) as BookingView
    ).status;

  const write = async (
    userId: string,
    bookingId: string,
    rating: number,
    text?: string,
  ): Promise<BookingReviewsView> =>
    bookings.send(
      BookingsRpc.reviewWrite,
      { bookingId, rating, text },
      await as(userId),
    );

  const reviewsOf = async (userId: string): Promise<ReviewView[]> =>
    (
      (await bookings.send(BookingsRpc.userReviews, {
        userId,
      })) as UserReviewsResponse
    ).reviews;

  async function outbox(routingKey: string, field: string, value: string) {
    const rows: Array<{ payload: Record<string, unknown> }> =
      await bookings.dataSource.query(
        `SELECT envelope->'payload' AS payload FROM outbox
          WHERE routing_key = $1 AND envelope->'payload'->>$2 = $3
          ORDER BY id`,
        [routingKey, field, value],
      );
    return rows.map((r) => r.payload);
  }

  describe('reviews (ADR-0030)', () => {
    it('keeps each review hidden until both wrote theirs, then publishes both', async () => {
      const { lender, renter, id } = await completed();
      expect(await status(renter, id)).toBe('COMPLETED');
      const [invite] = await outbox('review.invited.v1', 'bookingId', id);
      expect(invite).toMatchObject({ round: 1 });
      expect(invite['askUserIds']).toEqual(
        expect.arrayContaining([lender, renter]),
      );

      const mine = await write(renter, id, 5, 'Great drill, easy pickup.');
      expect(mine).toMatchObject({ canReview: false, otherReviewed: false });
      expect(mine.mine?.publishedAt).toBeNull();
      const lenderView: BookingReviewsView = await bookings.send(
        BookingsRpc.reviewsOfBooking,
        { bookingId: id },
        await as(lender),
      );
      expect(lenderView).toMatchObject({
        canReview: true,
        otherReviewed: true,
        theirs: null,
      });
      expect(await reviewsOf(lender)).toEqual([]);

      expect(
        await failure(write(lender, id, 4, 'Call me on 6912345678 please')),
      ).toBe('VALIDATION_FAILED');
      const both = await write(lender, id, 4);
      expect(both.theirs).toMatchObject({ rating: 5, hadClaim: false });
      expect(await failure(write(lender, id, 3))).toBe('REVIEW_UNAVAILABLE');
      expect(await reviewsOf(lender)).toHaveLength(1);

      const created = await outbox('review.created.v1', 'bookingId', id);
      expect(created).toHaveLength(2);
      expect(
        created.find((p) => p['subjectId'] === lender)?.['subject'],
      ).toEqual({ count: 1, total: 5 });

      // One public reply, by the reviewed person only.
      const reviewId = both.theirs!.id;
      expect(
        await failure(
          bookings.send(
            BookingsRpc.reviewReply,
            { reviewId, reply: 'Thanks!' },
            await as(renter),
          ),
        ),
      ).toBe('NOT_FOUND');
      const replied: ReviewView = await bookings.send(
        BookingsRpc.reviewReply,
        { reviewId, reply: 'Thanks, come again!' },
        await as(lender),
      );
      expect(replied.reply).toBe('Thanks, come again!');
      expect(
        await failure(
          bookings.send(
            BookingsRpc.reviewReply,
            { reviewId, reply: 'Again' },
            await as(lender),
          ),
        ),
      ).toBe('REVIEW_UNAVAILABLE');

      const trust: TrustSignals = await bookings.send(
        BookingsRpc.trustSignals,
        { userId: lender },
      );
      expect(trust).toMatchObject({
        ratingAverage: 5,
        ratingCount: 1,
        completedRentals: 1,
        emailVerified: true,
        idVerified: true,
      });

      const stranger = await bookings.addUser();
      expect(await failure(write(stranger, id, 5))).toBe('NOT_FOUND');
    });

    it('refuses reviews of bookings that did not complete', async () => {
      const { renter, id } = await confirmed();
      expect(await failure(write(renter, id, 5))).toBe('REVIEW_UNAVAILABLE');
    });

    it('reminds those who have not reviewed at day 7 and publishes at the close', async () => {
      const { lender, renter, id } = await completed();
      await write(renter, id, 3);
      const sweeper = bookings.app.get(ReviewSweeper);

      await bookings.dataSource.query(
        `UPDATE review_windows SET remind_at = $2 WHERE booking_id = $1`,
        [id, new Date(Date.now() - 60_000)],
      );
      await sweeper.sweep();
      await sweeper.sweep(); // claimed once
      const invites = await outbox('review.invited.v1', 'bookingId', id);
      expect(invites).toHaveLength(2);
      expect(invites[1]).toMatchObject({ round: 2, askUserIds: [lender] });

      await bookings.dataSource.query(
        `UPDATE review_windows SET closes_at = $2 WHERE booking_id = $1`,
        [id, new Date(Date.now() - 60_000)],
      );
      await sweeper.sweep();
      expect(await reviewsOf(lender)).toHaveLength(1);
      expect(await failure(write(lender, id, 5))).toBe('REVIEW_UNAVAILABLE');
      expect(await outbox('review.created.v1', 'bookingId', id)).toHaveLength(
        1,
      );
    });
  });

  describe('ID check for high deposits (ADR-0032)', () => {
    it('asks renters for a verified ID from a €150 deposit', async () => {
      const lender = await bookings.addUser();
      const renter = await bookings.addUser({ payable: false });
      const high = await bookings.addItem(lender, { depositCents: 15_000 });
      const low = await bookings.addItem(lender, { depositCents: 14_999 });
      expect(await failure(request(renter, high.itemId))).toBe(
        'ID_VERIFICATION_REQUIRED',
      );
      await request(renter, low.itemId);

      await bookings.receive(
        createEnvelope(UserVerifiedV1, { userId: renter }),
      );
      await request(renter, high.itemId);
    });
  });

  describe('suspensions and removed listings (ADR-0031)', () => {
    it('cancels a suspended person’s bookings that have not started, and blocks them until lifted', async () => {
      const { lender, renter, id } = await confirmed();
      await bookings.receive(
        createEnvelope(UserSuspendedV1, { userId: renter, until: null }),
      );
      expect(await status(lender, id)).toBe('CANCELLED');
      const [cancelled] = await outbox('booking.cancelled.v1', 'bookingId', id);
      expect(cancelled).toMatchObject({
        reason: 'ACCOUNT_SUSPENDED',
        suspendedUserId: renter,
      });
      expect(cancelled['erasedUserId']).toBeUndefined();

      const item = await bookings.addItem(lender);
      expect(await failure(request(renter, item.itemId))).toBe(
        'UNAUTHENTICATED',
      );
      await bookings.receive(
        createEnvelope(UserUnsuspendedV1, { userId: renter }),
      );
      await request(renter, item.itemId);
    });

    it('treats a suspension that ran out as lifted', async () => {
      const lender = await bookings.addUser();
      const renter = await bookings.addUser();
      await bookings.receive(
        createEnvelope(UserSuspendedV1, {
          userId: renter,
          until: new Date(Date.now() - 1000).toISOString(),
        }),
      );
      const item = await bookings.addItem(lender);
      await request(renter, item.itemId);
    });

    it('cancels the bookings of a removed listing', async () => {
      const { lender, item, id } = await confirmed();
      await bookings.receive(
        createEnvelope(ItemRemovedV1, {
          itemId: item.itemId,
          lenderId: lender,
          title: item.title,
          note: 'Prohibited item under our terms.',
        }),
      );
      expect(await status(lender, id)).toBe('CANCELLED');
      const [cancelled] = await outbox('booking.cancelled.v1', 'bookingId', id);
      expect(cancelled).toMatchObject({ reason: 'ITEM_REMOVED' });
    });
  });

  describe('admin decisions (ADR-0031)', () => {
    const decide = async (
      bookingId: string,
      decision: 'PICKED_UP' | 'NO_HANDOFF' | 'RETURNED',
      note = 'Both sent photos; decided on them.',
    ): Promise<AdminCaseView> =>
      bookings.send(
        BookingsRpc.adminDecideHandoff,
        { bookingId, decision, note },
        await asAdmin(),
      );

    const underReview = (id: string, reason: string) =>
      bookings.dataSource.query(
        `UPDATE bookings SET review_reason = $2, handoff_due_at = NULL
          WHERE id = $1`,
        [id, reason],
      );

    it('settles a pickup under review either way, with the reasons', async () => {
      const a = await confirmed();
      const b = await confirmed();
      expect(await failure(decide(a.id, 'NO_HANDOFF'))).toBe('INVALID_STATE');
      await underReview(a.id, 'PICKUP_UNCONFIRMED');
      await underReview(b.id, 'PICKUP_UNCONFIRMED');

      const counts: AdminQueueCounts = await bookings.send(
        BookingsRpc.adminCounts,
        {},
        await asAdmin(),
      );
      expect(counts.inReview).toBeGreaterThanOrEqual(2);
      expect(
        await failure(
          bookings.send(BookingsRpc.adminCounts, {}, await as(a.lender)),
        ),
      ).toBe('FORBIDDEN');

      const view: AdminCaseView = await bookings.send(
        BookingsRpc.adminCase,
        { bookingId: a.id },
        await asAdmin(),
      );
      expect(view.booking.id).toBe(a.id);
      expect(await failure(decide(a.id, 'RETURNED'))).toBe('VALIDATION_FAILED');
      expect(await failure(decide(a.id, 'NO_HANDOFF', 'short'))).toBe(
        'VALIDATION_FAILED',
      );

      await decide(a.id, 'NO_HANDOFF');
      expect(await status(a.lender, a.id)).toBe('EXPIRED');
      const [expired] = await outbox('booking.expired.v1', 'bookingId', a.id);
      expect(expired).toMatchObject({ reason: 'NO_HANDOFF' });
      const [resolved] = await outbox(
        'booking.review_resolved.v1',
        'bookingId',
        a.id,
      );
      expect(resolved).toMatchObject({
        reason: 'PICKUP_UNCONFIRMED',
        decision: 'NO_HANDOFF',
        note: 'Both sent photos; decided on them.',
      });

      const picked = await decide(b.id, 'PICKED_UP');
      expect(picked.booking.status).toBe('PICKED_UP');
      expect(picked.handoffs).toEqual([
        expect.objectContaining({ phase: 'PICKUP', method: 'ADMIN' }),
      ]);
      // The return under review: marked returned, which completes it here
      // (no deposit, nothing to claim).
      await underReview(b.id, 'RETURN_UNCONFIRMED');
      expect(await failure(decide(b.id, 'PICKED_UP'))).toBe(
        'VALIDATION_FAILED',
      );
      await decide(b.id, 'RETURNED');
      expect(await status(b.lender, b.id)).toBe('COMPLETED');

      const audit: Array<{ action: string }> = await bookings.dataSource.query(
        `SELECT action FROM admin_actions WHERE admin_id = $1
            AND target_id = ANY($2::uuid[]) ORDER BY created_at`,
        [admin, [a.id, b.id]],
      );
      expect(audit.map((r) => r.action)).toEqual([
        'VIEW_CASE',
        'HANDOFF_NO_HANDOFF',
        'HANDOFF_PICKED_UP',
        'HANDOFF_RETURNED',
      ]);
    });

    it('removes a reported message: the text goes, the sender is told', async () => {
      const lender = await bookings.addUser();
      const renter = await bookings.addUser();
      const item = await bookings.addItem(lender);
      const conversation: ConversationView = await bookings.send(
        MessagingRpc.start,
        { itemId: item.itemId },
        await as(renter),
      );
      const sent: MessageView = await bookings.send(
        MessagingRpc.send,
        {
          conversationId: conversation.id,
          messageId: randomUUID(),
          text: 'Pay me outside the app, it is cheaper',
        },
        await as(renter),
      );
      await bookings.send(
        MessagingRpc.report,
        { messageId: sent.id, reason: 'SCAM' },
        await as(lender),
      );

      const { reports }: AdminMessageReportsResponse = await bookings.send(
        BookingsRpc.adminMessageReports,
        {},
        await asAdmin(),
      );
      const report = reports.find((r) => r.messageId === sent.id);
      expect(report).toMatchObject({
        text: 'Pay me outside the app, it is cheaper',
        senderId: renter,
        reports: [expect.objectContaining({ reporterId: lender })],
      });

      await bookings.send(
        BookingsRpc.adminDecideMessageReport,
        {
          messageId: sent.id,
          action: 'REMOVE',
          note: 'Asking to pay outside BorrowBox.',
        },
        await asAdmin(),
      );
      const { messages }: ListMessagesResponse = await bookings.send(
        MessagingRpc.messages,
        { conversationId: conversation.id },
        await as(lender),
      );
      expect(messages.find((m) => m.id === sent.id)).toMatchObject({
        removed: true,
        text: null,
      });
      const [removed] = await outbox(
        'message.removed.v1',
        'messageId',
        sent.id,
      );
      expect(removed).toMatchObject({ senderId: renter, itemId: item.itemId });
      expect(
        await failure(
          bookings.send(
            BookingsRpc.adminDecideMessageReport,
            {
              messageId: sent.id,
              action: 'DISMISS',
              note: 'Asking to pay outside BorrowBox.',
            },
            await asAdmin(),
          ),
        ),
      ).toBe('INVALID_STATE');
    });

    it('takes down a reported review and sends the new summary', async () => {
      const { lender, renter, id } = await completed();
      await write(renter, id, 1, 'Terrible person, avoid.');
      const both = await write(lender, id, 5);
      const reviewId = both.theirs!.id;
      await bookings.send(
        BookingsRpc.reviewReport,
        { reviewId, reason: 'ABUSE' },
        await as(lender),
      );
      const { reports }: AdminReviewReportsResponse = await bookings.send(
        BookingsRpc.adminReviewReports,
        {},
        await asAdmin(),
      );
      expect(reports.find((r) => r.review.id === reviewId)?.subjectId).toBe(
        lender,
      );
      await bookings.send(
        BookingsRpc.adminDecideReviewReport,
        { reviewId, action: 'REMOVE', note: 'Insults, not an experience.' },
        await asAdmin(),
      );
      expect(await reviewsOf(lender)).toEqual([]);
      const [removed] = await outbox('review.removed.v1', 'reviewId', reviewId);
      expect(removed).toMatchObject({
        authorId: renter,
        subject: { count: 0, total: 0 },
      });
    });
  });

  describe('GDPR', () => {
    it('exports reviews and keeps an erased person’s reviews of others as a former member', async () => {
      const { lender, renter, id } = await completed();
      await write(renter, id, 4, 'Fine.');
      await write(lender, id, 5, 'Lovely renter.');
      const exported: BookingsDataExport = await bookings.send(
        BookingsRpc.exportMe,
        {},
        await as(renter),
      );
      expect(exported.reviewsWritten).toHaveLength(1);
      expect(exported.reviewsReceived).toEqual([
        expect.objectContaining({ text: 'Lovely renter.' }),
      ]);

      await bookings.deleteUser(renter);
      expect(await reviewsOf(renter)).toEqual([]);
      const [left] = await reviewsOf(lender);
      expect(left).toMatchObject({ text: 'Fine.' });
      expect(left.author.displayName).toBeNull();
    });
  });
});
