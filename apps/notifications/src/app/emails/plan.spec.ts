import type { BookingSnapshotV1 } from '@borrowbox/contracts';
import {
  ERASURE_EMAIL_DELAY_MS,
  onAccepted,
  onCancelled,
  onConfirmed,
  onDeclined,
  onDisputeDisagreed,
  onDisputeResolved,
  onDisputed,
  onExpired,
  onHandoffUnconfirmed,
  onPaid,
  onPaymentFailed,
  onRefunded,
  onRequested,
  onReturned,
  onReviewRequested,
  onSettled,
  onItemRemoved,
  onMessageRemoved,
  onReviewCreated,
  onReviewInvited,
  onReviewRemoved,
  onReviewResolved,
} from './plan';

const booking: BookingSnapshotV1 = {
  bookingId: '00000000-0000-4000-8000-000000000001',
  itemId: '00000000-0000-4000-8000-000000000002',
  itemTitle: 'Drill',
  lenderId: 'lender',
  renterId: 'renter',
  start: '2026-11-01T10:00:00.000Z',
  end: '2026-11-01T12:00:00.000Z',
  rentCents: 400,
  depositCents: 5000,
};

const who = (emails: Array<{ kind: string; recipientId: string }>) =>
  emails.map((e) => `${e.kind}>${e.recipientId}`);

describe('which booking emails go to whom (N1)', () => {
  it('asks the lender about a request, unless it came from their own offer', () => {
    expect(who(onRequested(booking))).toEqual(['BOOKING_REQUESTED>lender']);
    expect(onRequested({ ...booking, offerId: 'offer' })).toEqual([]);
  });

  it('tells the renter about an acceptance, and the lender that their offer was booked', () => {
    expect(who(onAccepted(booking))).toEqual(['BOOKING_ACCEPTED>renter']);
    expect(who(onAccepted({ ...booking, offerId: 'offer' }))).toEqual([
      'BOOKING_ACCEPTED>renter',
      'OFFER_BOOKED>lender',
    ]);
  });

  it('tells both to arrange the meeting once confirmed', () => {
    expect(who(onConfirmed(booking))).toEqual([
      'BOOKING_CONFIRMED>renter',
      'BOOKING_CONFIRMED>lender',
    ]);
  });

  it('tells the renter about a decline, with its reason', () => {
    const [email] = onDeclined({ ...booking, reason: 'OVERLAP' });
    expect(email).toMatchObject({
      kind: 'BOOKING_DECLINED',
      recipientId: 'renter',
      data: { otherId: 'lender', reason: 'OVERLAP' },
    });
  });

  it('tells the lender too when a request expired unanswered', () => {
    expect(who(onExpired({ ...booking, reason: 'NO_ANSWER' }))).toEqual([
      'BOOKING_EXPIRED>renter',
      'BOOKING_EXPIRED>lender',
    ]);
    expect(who(onExpired({ ...booking, reason: 'STARTED' }))).toEqual([
      'BOOKING_EXPIRED>renter',
    ]);
    // Unpaid in time: the lender learns it won't go ahead too.
    expect(who(onExpired({ ...booking, reason: 'PAYMENT_TIMEOUT' }))).toEqual([
      'BOOKING_EXPIRED>renter',
      'BOOKING_EXPIRED>lender',
    ]);
    // Nobody confirmed the pickup: both hear it ended (ADR-0026).
    expect(who(onExpired({ ...booking, reason: 'NO_HANDOFF' }))).toEqual([
      'BOOKING_EXPIRED>renter',
      'BOOKING_EXPIRED>lender',
    ]);
  });

  it('asks only those who have not answered whether a handoff happened', () => {
    const asked = onHandoffUnconfirmed({
      ...booking,
      phase: 'PICKUP',
      round: 2,
      askUserIds: ['renter'],
      decideAt: '2026-11-04T10:00:00.000Z',
    });
    expect(who(asked)).toEqual(['HANDOFF_QUESTION>renter']);
    expect(asked[0].data).toMatchObject({
      otherId: 'lender',
      phase: 'PICKUP',
      round: 2,
      decideAt: '2026-11-04T10:00:00.000Z',
    });
  });

  it('tells both the item was returned, with the claim window if any', () => {
    const emails = onReturned({
      ...booking,
      claimUntil: '2026-11-03T12:00:00.000Z',
    });
    expect(who(emails)).toEqual([
      'BOOKING_RETURNED>renter',
      'BOOKING_RETURNED>lender',
    ]);
    expect(emails[1].data.claimUntil).toBe('2026-11-03T12:00:00.000Z');
    expect(
      onReturned({ ...booking, claimUntil: null })[0].data.claimUntil,
    ).toBeUndefined();
  });

  it('tells the renter about a claim, and the right side how it ended (ADR-0028)', () => {
    const filed = onDisputed({ ...booking, claimCents: 3000 });
    expect(who(filed)).toEqual(['CLAIM_FILED>renter']);
    expect(filed[0].data.amountCents).toBe(3000);
    expect(who(onDisputeDisagreed({ ...booking, claimCents: 3000 }))).toEqual([
      'CLAIM_DISAGREED>lender',
    ]);
    const resolved = (
      resolvedBy: 'RENTER_AGREED' | 'LENDER_WITHDREW' | 'ADMIN',
    ) =>
      onDisputeResolved({
        ...booking,
        claimCents: 3000,
        awardCents: resolvedBy === 'LENDER_WITHDREW' ? 0 : 1500,
        resolvedBy,
      });
    expect(who(resolved('RENTER_AGREED'))).toEqual(['CLAIM_AGREED>lender']);
    expect(who(resolved('LENDER_WITHDREW'))).toEqual([
      'CLAIM_WITHDRAWN>renter',
    ]);
    const decided = resolved('ADMIN');
    expect(who(decided)).toEqual([
      'CLAIM_DECIDED>renter',
      'CLAIM_DECIDED>lender',
    ]);
    expect(decided[1].data.amountCents).toBe(1500);
  });

  it('tells both an admin will look into a handoff', () => {
    expect(
      who(onReviewRequested({ ...booking, reason: 'PICKUP_UNCONFIRMED' })),
    ).toEqual(['BOOKING_IN_REVIEW>renter', 'BOOKING_IN_REVIEW>lender']);
  });

  it('tells both people once a booking is paid', () => {
    expect(who(onPaid(booking))).toEqual([
      'BOOKING_PAID>renter',
      'BOOKING_PAID>lender',
    ]);
  });

  it('tells the renter a payment failed, with what to pay and by when', () => {
    const [email] = onPaymentFailed({
      bookingId: booking.bookingId,
      renterId: 'renter',
      lenderId: 'lender',
      itemTitle: 'Drill',
      amountCents: 7200,
      payBy: '2026-11-01T09:00:00.000Z',
    });
    expect(email).toEqual({
      kind: 'PAYMENT_FAILED',
      recipientId: 'renter',
      data: {
        otherId: 'lender',
        itemTitle: 'Drill',
        bookingId: booking.bookingId,
        chargeCents: 7200,
        payBy: '2026-11-01T09:00:00.000Z',
      },
    });
  });

  it('tells the renter their refund is on its way', () => {
    expect(
      onRefunded({
        bookingId: booking.bookingId,
        renterId: 'renter',
        lenderId: 'lender',
        itemTitle: 'Drill',
        amountCents: 7000,
      }),
    ).toEqual([
      {
        kind: 'REFUND_ISSUED',
        recipientId: 'renter',
        data: {
          otherId: 'lender',
          itemTitle: 'Drill',
          bookingId: booking.bookingId,
          amountCents: 7000,
        },
      },
    ]);
  });

  it('tells the renter the deposit is back and the lender they were paid, skipping zeros', () => {
    const settled = {
      bookingId: booking.bookingId,
      renterId: 'renter',
      lenderId: 'lender',
      itemTitle: 'Drill',
    };
    expect(
      who(
        onSettled({ ...settled, payoutCents: 1850, depositRefundCents: 5000 }),
      ),
    ).toEqual(['DEPOSIT_RETURNED>renter', 'PAYOUT_SENT>lender']);
    expect(
      who(onSettled({ ...settled, payoutCents: 1850, depositRefundCents: 0 })),
    ).toEqual(['PAYOUT_SENT>lender']);
    expect(
      onSettled({ ...settled, payoutCents: 0, depositRefundCents: 5000 })[0]
        .data.amountCents,
    ).toBe(5000);
  });

  it('carries the fee and the pay-by time of an accepted booking', () => {
    const [email] = onAccepted({
      ...booking,
      feeCents: 200,
      payBy: '2026-11-01T09:00:00.000Z',
    });
    expect(email.data).toMatchObject({
      feeCents: 200,
      payBy: '2026-11-01T09:00:00.000Z',
    });
  });

  it.each([
    ['RENTER', ['BOOKING_CANCELLED>lender']],
    ['LENDER', ['BOOKING_CANCELLED>renter']],
    ['ITEM_DELETED', ['BOOKING_CANCELLED>renter']],
    [
      'ACCOUNT_DELETED',
      ['BOOKING_CANCELLED>renter', 'BOOKING_CANCELLED>lender'],
    ],
  ] as const)('a cancellation by %s reaches %p', (reason, expected) => {
    expect(who(onCancelled({ ...booking, reason }))).toEqual(expected);
  });

  it("delays an erasure's cancellations until the erasure is processed", () => {
    for (const email of onCancelled({
      ...booking,
      reason: 'ACCOUNT_DELETED',
    })) {
      expect(email.delayMs).toBe(ERASURE_EMAIL_DELAY_MS);
    }
    for (const email of onCancelled({ ...booking, reason: 'RENTER' })) {
      expect(email.delayMs).toBeUndefined();
    }
  });

  it('never stores names or text, only ids, times and amounts', () => {
    const [email] = onRequested(booking);
    expect(Object.keys(email.data).sort()).toEqual([
      'bookingId',
      'depositCents',
      'end',
      'itemTitle',
      'otherId',
      'rentCents',
      'start',
    ]);
  });
});

describe('reviews and admin decisions (ADR-0030, ADR-0031)', () => {
  const NOTE = 'Both sent photos of the handoff.';

  it('asks those not yet reviewed, naming the other side', () => {
    const invites = onReviewInvited({
      bookingId: booking.bookingId,
      itemTitle: 'Drill',
      renterId: 'renter',
      lenderId: 'lender',
      askUserIds: ['lender'],
      reviewUntil: '2026-11-15T12:00:00.000Z',
      round: 2,
    });
    expect(who(invites)).toEqual(['REVIEW_INVITED>lender']);
    expect(invites[0].data).toMatchObject({ otherId: 'renter', round: 2 });
  });

  it('tells the reviewed person the stars, never the text', () => {
    const [email] = onReviewCreated({
      reviewId: 'r',
      bookingId: booking.bookingId,
      itemTitle: 'Drill',
      authorId: 'renter',
      subjectId: 'lender',
      rating: 4,
      subject: { count: 1, total: 4 },
    });
    expect(email).toMatchObject({
      kind: 'REVIEW_RECEIVED',
      recipientId: 'lender',
      data: { otherId: 'renter', rating: 4 },
    });
  });

  it('tells both what an admin decided about a handoff, with the reasons', () => {
    const emails = onReviewResolved({
      ...booking,
      reason: 'PICKUP_UNCONFIRMED',
      decision: 'NO_HANDOFF',
      note: NOTE,
    });
    expect(who(emails)).toEqual([
      'HANDOFF_DECIDED>renter',
      'HANDOFF_DECIDED>lender',
    ]);
    expect(emails[0].data).toMatchObject({ reason: 'NO_HANDOFF', note: NOTE });
  });

  it('tells the author of whatever an admin removed, with the reasons', () => {
    expect(
      who(
        onItemRemoved({
          itemId: 'i',
          lenderId: 'lender',
          title: 'Drill',
          note: NOTE,
        }),
      ),
    ).toEqual(['LISTING_REMOVED>lender']);
    expect(
      who(
        onMessageRemoved({
          messageId: 'm',
          conversationId: 'c',
          itemId: 'i',
          itemTitle: 'Drill',
          senderId: 'renter',
          note: NOTE,
        }),
      ),
    ).toEqual(['MESSAGE_REMOVED>renter']);
    expect(
      who(
        onReviewRemoved({
          reviewId: 'r',
          bookingId: booking.bookingId,
          authorId: 'renter',
          subjectId: 'lender',
          itemTitle: 'Drill',
          note: NOTE,
          subject: { count: 0, total: 0 },
        }),
      ),
    ).toEqual(['REVIEW_REMOVED>renter']);
  });

  it('tells the other side of a suspension, and the renter of a removed listing', () => {
    expect(
      who(
        onCancelled({
          ...booking,
          reason: 'ACCOUNT_SUSPENDED',
          suspendedUserId: 'renter',
        }),
      ),
    ).toEqual(['BOOKING_CANCELLED>lender']);
    expect(
      who(
        onCancelled({
          ...booking,
          reason: 'ACCOUNT_SUSPENDED',
          suspendedUserId: 'lender',
        }),
      ),
    ).toEqual(['BOOKING_CANCELLED>renter']);
    expect(who(onCancelled({ ...booking, reason: 'ITEM_REMOVED' }))).toEqual([
      'BOOKING_CANCELLED>renter',
    ]);
  });
});
