import type {
  BookingCancelledV1Payload,
  BookingDeclinedV1Payload,
  BookingExpiredV1Payload,
  BookingHandoffUnconfirmedV1Payload,
  BookingReturnedV1Payload,
  BookingReviewRequestedV1Payload,
  BookingDisputedV1Payload,
  BookingSnapshotV1,
  DisputeDisagreedV1Payload,
  DisputeResolvedV1Payload,
  ConversationUnreadV1Payload,
  EmailKind,
  OfferSentV1Payload,
  PaymentFailedV1Payload,
  PaymentRefundedV1Payload,
  PaymentSettledV1Payload,
  BookingReviewResolvedV1Payload,
  ItemRemovedV1Payload,
  MessageRemovedV1Payload,
  ReviewCreatedV1Payload,
  ReviewInvitedV1Payload,
  ReviewRemovedV1Payload,
} from '@borrowbox/contracts';

/**
 * What an email needs, stored with its job. Ids, the item title, times and
 * amounts: never message text, never names (looked up when sending, so a
 * deleted person's name is never used). An admin's decision also carries
 * its statement of reasons (`note`, ADR-0031), written for the recipient.
 */
export interface EmailData {
  /** The person the email is about; their name is looked up when sending. */
  otherId: string;
  itemTitle: string;
  bookingId?: string;
  conversationId?: string;
  offerId?: string;
  start?: string;
  end?: string;
  rentCents?: number;
  depositCents?: number;
  /** The renter's service fee (ADR-0020). */
  feeCents?: number;
  /** What the renter pays (`payment.failed`). */
  chargeCents?: number;
  /** Money sent back or paid out (`payment.refunded`, `payment.settled`). */
  amountCents?: number;
  /** When an accepted booking expires unless paid. */
  payBy?: string;
  expiresAt?: string;
  reason?: string;
  unreadCount?: number;
  /** Handoffs (ADR-0026): which one, the round of asking, the deadline. */
  phase?: string;
  round?: number;
  decideAt?: string;
  /** Until when the lender can report damage. */
  claimUntil?: string;
  /** Reviews (ADR-0030): until when one can review, the stars received. */
  reviewUntil?: string;
  rating?: number;
  /** An admin's statement of reasons (ADR-0031). */
  note?: string;
}

export interface PlannedEmail {
  kind: EmailKind;
  recipientId: string;
  data: EmailData;
  /** Not sent before this much time has passed (default: at once). */
  delayMs?: number;
}

/**
 * An erasure's cancellations wait this long, so Notifications has processed
 * the same `user.deletion_requested` first and the erased person's copy is
 * dropped instead of sent (the events can arrive in either order).
 */
export const ERASURE_EMAIL_DELAY_MS = 10 * 60 * 1000;

type Booking = BookingSnapshotV1;

function bookingData(b: Booking, otherId: string, reason?: string): EmailData {
  return {
    otherId,
    itemTitle: b.itemTitle,
    bookingId: b.bookingId,
    start: b.start,
    end: b.end,
    rentCents: b.rentCents,
    depositCents: b.depositCents,
    ...(b.feeCents !== undefined ? { feeCents: b.feeCents } : {}),
    ...(b.payBy ? { payBy: b.payBy } : {}),
    ...(b.offerId ? { offerId: b.offerId } : {}),
    ...(reason ? { reason } : {}),
  };
}

const toLender = (kind: EmailKind, b: Booking, reason?: string) => ({
  kind,
  recipientId: b.lenderId,
  data: bookingData(b, b.renterId, reason),
});
const toRenter = (kind: EmailKind, b: Booking, reason?: string) => ({
  kind,
  recipientId: b.renterId,
  data: bookingData(b, b.lenderId, reason),
});

/** booking.requested.v1: the lender is asked, unless the booking came from their own offer. */
export function onRequested(b: Booking): PlannedEmail[] {
  return b.offerId ? [] : [toLender('BOOKING_REQUESTED', b)];
}

/** booking.accepted.v1: the renter hears; for an offer, the lender learns it was booked. */
export function onAccepted(b: Booking): PlannedEmail[] {
  return b.offerId
    ? [toRenter('BOOKING_ACCEPTED', b), toLender('OFFER_BOOKED', b)]
    : [toRenter('BOOKING_ACCEPTED', b)];
}

/** booking.paid.v1: it goes ahead; both arrange where and when to meet. */
export function onPaid(b: Booking): PlannedEmail[] {
  return [toRenter('BOOKING_PAID', b), toLender('BOOKING_PAID', b)];
}

/** payment.failed.v1: the renter may try again until the pay-by time. */
export function onPaymentFailed(p: PaymentFailedV1Payload): PlannedEmail[] {
  return [
    {
      kind: 'PAYMENT_FAILED',
      recipientId: p.renterId,
      data: {
        otherId: p.lenderId,
        itemTitle: p.itemTitle,
        bookingId: p.bookingId,
        chargeCents: p.amountCents,
        payBy: p.payBy,
      },
    },
  ];
}

/** payment.refunded.v1: the renter's refund is on its way (ADR-0021). */
export function onRefunded(p: PaymentRefundedV1Payload): PlannedEmail[] {
  return [
    {
      kind: 'REFUND_ISSUED',
      recipientId: p.renterId,
      data: {
        otherId: p.lenderId,
        itemTitle: p.itemTitle,
        bookingId: p.bookingId,
        amountCents: p.amountCents,
      },
    },
  ];
}

/** payment.settled.v1: the deposit goes back, the lender is paid (each when not 0). */
export function onSettled(p: PaymentSettledV1Payload): PlannedEmail[] {
  const base = { itemTitle: p.itemTitle, bookingId: p.bookingId };
  const emails: PlannedEmail[] = [];
  if (p.depositRefundCents > 0) {
    emails.push({
      kind: 'DEPOSIT_RETURNED',
      recipientId: p.renterId,
      data: { ...base, otherId: p.lenderId, amountCents: p.depositRefundCents },
    });
  }
  if (p.payoutCents > 0) {
    emails.push({
      kind: 'PAYOUT_SENT',
      recipientId: p.lenderId,
      data: { ...base, otherId: p.renterId, amountCents: p.payoutCents },
    });
  }
  return emails;
}

/** booking.confirmed.v1: both arrange where and when to meet (ADR-0015). */
export function onConfirmed(b: Booking): PlannedEmail[] {
  return [toRenter('BOOKING_CONFIRMED', b), toLender('BOOKING_CONFIRMED', b)];
}

export function onDeclined(b: BookingDeclinedV1Payload): PlannedEmail[] {
  return [toRenter('BOOKING_DECLINED', b, b.reason)];
}

/**
 * The renter always; the lender too when they never answered, it wasn't
 * paid, or nobody confirmed the pickup.
 */
export function onExpired(b: BookingExpiredV1Payload): PlannedEmail[] {
  return b.reason === 'NO_ANSWER' ||
    b.reason === 'PAYMENT_TIMEOUT' ||
    b.reason === 'NO_HANDOFF'
    ? [
        toRenter('BOOKING_EXPIRED', b, b.reason),
        toLender('BOOKING_EXPIRED', b, b.reason),
      ]
    : [toRenter('BOOKING_EXPIRED', b, b.reason)];
}

/**
 * The other side of whoever cancelled; for a deleted or removed item, the
 * renter; for a suspension, the one not suspended.
 */
export function onCancelled(b: BookingCancelledV1Payload): PlannedEmail[] {
  switch (b.reason) {
    case 'RENTER':
      return [toLender('BOOKING_CANCELLED', b, b.reason)];
    case 'LENDER':
    case 'ITEM_DELETED':
    case 'ITEM_REMOVED':
      return [toRenter('BOOKING_CANCELLED', b, b.reason)];
    case 'ACCOUNT_SUSPENDED':
      // The other side; the suspended person heard from Identity (ADR-0031).
      return b.suspendedUserId === b.renterId
        ? [toLender('BOOKING_CANCELLED', b, b.reason)]
        : [toRenter('BOOKING_CANCELLED', b, b.reason)];
    case 'ACCOUNT_DELETED':
      // Either side may be the erased one: both are planned, and the erased
      // person's copy is dropped once they're forgotten (hence the delay).
      return [
        toRenter('BOOKING_CANCELLED', b, b.reason),
        toLender('BOOKING_CANCELLED', b, b.reason),
      ].map((e) => ({ ...e, delayMs: ERASURE_EMAIL_DELAY_MS }));
  }
}

/**
 * booking.handoff_unconfirmed.v1: "did the pickup (return) happen?" to
 * those who haven't answered yet (ADR-0026).
 */
export function onHandoffUnconfirmed(
  b: BookingHandoffUnconfirmedV1Payload,
): PlannedEmail[] {
  return b.askUserIds.map((recipientId) => ({
    kind: 'HANDOFF_QUESTION',
    recipientId,
    data: {
      ...bookingData(b, recipientId === b.lenderId ? b.renterId : b.lenderId),
      phase: b.phase,
      round: b.round,
      decideAt: b.decideAt,
    },
  }));
}

/** booking.returned.v1: both, with the claim window's end if there is one. */
export function onReturned(b: BookingReturnedV1Payload): PlannedEmail[] {
  const extra = b.claimUntil ? { claimUntil: b.claimUntil } : {};
  return [toRenter('BOOKING_RETURNED', b), toLender('BOOKING_RETURNED', b)].map(
    (e) => ({ ...e, data: { ...e.data, ...extra } }),
  );
}

/** booking.review_requested.v1: both hear an admin will look into it. */
export function onReviewRequested(
  b: BookingReviewRequestedV1Payload,
): PlannedEmail[] {
  return [
    toRenter('BOOKING_IN_REVIEW', b, b.reason),
    toLender('BOOKING_IN_REVIEW', b, b.reason),
  ];
}

/** booking.disputed.v1: the renter learns of the claim and how to answer (ADR-0028). */
export function onDisputed(b: BookingDisputedV1Payload): PlannedEmail[] {
  const e = toRenter('CLAIM_FILED', b);
  return [{ ...e, data: { ...e.data, amountCents: b.claimCents ?? 0 } }];
}

/** dispute.disagreed.v1: the lender learns an admin will decide. */
export function onDisputeDisagreed(
  b: DisputeDisagreedV1Payload,
): PlannedEmail[] {
  const e = toLender('CLAIM_DISAGREED', b);
  return [{ ...e, data: { ...e.data, amountCents: b.claimCents } }];
}

/**
 * dispute.resolved.v1: the other side of whoever ended it; both when an
 * admin decided. The settlement emails follow with the money.
 */
export function onDisputeResolved(b: DisputeResolvedV1Payload): PlannedEmail[] {
  const withAward = (e: PlannedEmail): PlannedEmail => ({
    ...e,
    data: { ...e.data, amountCents: b.awardCents },
  });
  switch (b.resolvedBy) {
    case 'RENTER_AGREED':
      return [withAward(toLender('CLAIM_AGREED', b))];
    case 'LENDER_WITHDREW':
      return [withAward(toRenter('CLAIM_WITHDRAWN', b))];
    case 'ADMIN':
      return [
        withAward(toRenter('CLAIM_DECIDED', b)),
        withAward(toLender('CLAIM_DECIDED', b)),
      ];
  }
}

export function onOfferSent(o: OfferSentV1Payload): PlannedEmail[] {
  return [
    {
      kind: 'OFFER_RECEIVED',
      recipientId: o.renterId,
      data: {
        otherId: o.lenderId,
        itemTitle: o.itemTitle,
        offerId: o.offerId,
        conversationId: o.conversationId,
        start: o.start,
        end: o.end,
        rentCents: o.rentCents,
        depositCents: o.depositCents,
        expiresAt: o.expiresAt,
      },
    },
  ];
}

export function onUnread(u: ConversationUnreadV1Payload): PlannedEmail[] {
  return [
    {
      kind: 'MESSAGES_UNREAD',
      recipientId: u.recipientId,
      data: {
        otherId: u.senderId,
        itemTitle: u.itemTitle,
        conversationId: u.conversationId,
        unreadCount: u.unreadCount,
      },
    },
  ];
}

// --- reviews (ADR-0030) ---------------------------------------------------------

/** review.invited.v1: those asked to review (both at first, then a reminder). */
export function onReviewInvited(r: ReviewInvitedV1Payload): PlannedEmail[] {
  return r.askUserIds.map((recipientId) => ({
    kind: 'REVIEW_INVITED',
    recipientId,
    data: {
      otherId: recipientId === r.lenderId ? r.renterId : r.lenderId,
      itemTitle: r.itemTitle,
      bookingId: r.bookingId,
      reviewUntil: r.reviewUntil,
      round: r.round,
    },
  }));
}

/** review.created.v1: the reviewed person, with the stars (never the text). */
export function onReviewCreated(r: ReviewCreatedV1Payload): PlannedEmail[] {
  return [
    {
      kind: 'REVIEW_RECEIVED',
      recipientId: r.subjectId,
      data: {
        otherId: r.authorId,
        itemTitle: r.itemTitle,
        bookingId: r.bookingId,
        rating: r.rating,
      },
    },
  ];
}

// --- the admin area (ADR-0031): each decision with its reasons --------------------

/** booking.review_resolved.v1: both learn what was decided, and why. */
export function onReviewResolved(
  b: BookingReviewResolvedV1Payload,
): PlannedEmail[] {
  return [
    toRenter('HANDOFF_DECIDED', b, b.decision),
    toLender('HANDOFF_DECIDED', b, b.decision),
  ].map((e) => ({ ...e, data: { ...e.data, note: b.note } }));
}

/** item.removed.v1: the lender. */
export function onItemRemoved(i: ItemRemovedV1Payload): PlannedEmail[] {
  return [
    {
      kind: 'LISTING_REMOVED',
      recipientId: i.lenderId,
      data: { otherId: i.lenderId, itemTitle: i.title, note: i.note },
    },
  ];
}

/** message.removed.v1: the sender. */
export function onMessageRemoved(m: MessageRemovedV1Payload): PlannedEmail[] {
  return [
    {
      kind: 'MESSAGE_REMOVED',
      recipientId: m.senderId,
      data: {
        otherId: m.senderId,
        itemTitle: m.itemTitle,
        conversationId: m.conversationId,
        note: m.note,
      },
    },
  ];
}

/** review.removed.v1: the review's writer. */
export function onReviewRemoved(r: ReviewRemovedV1Payload): PlannedEmail[] {
  return [
    {
      kind: 'REVIEW_REMOVED',
      recipientId: r.authorId,
      data: {
        otherId: r.subjectId,
        itemTitle: r.itemTitle,
        bookingId: r.bookingId,
        note: r.note,
      },
    },
  ];
}
