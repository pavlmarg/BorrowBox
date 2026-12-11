import { Inject, Injectable } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import type { AuthUser } from '@borrowbox/auth';
import {
  adminNote,
  BookingReviewResolvedV1,
  createEnvelope,
  MessageRemovedV1,
  ReviewRemovedV1,
  type AdminBookingView,
  type AdminCaseKind,
  type AdminCaseView,
  type AdminMessageReport,
  type AdminQueueCounts,
  type AdminReviewReport,
  type AdminUserBookings,
  type HandoffDecision,
  type ReportAction,
} from '@borrowbox/contracts';
import { addToOutbox } from '@borrowbox/outbox';
import { DATA_SOURCE } from '@borrowbox/service-kit';
import { moveBooking, type Cause } from '../bookings/booking-transitions';
import {
  findBooking,
  lockBooking,
  toSnapshot,
  toView,
  type BookingRow,
} from '../bookings/bookings.repository';
import { findClaim, toClaimView } from '../claims/claims.repository';
import { resolveClaim } from '../claims/resolve-claim';
import { ExpiryQueue } from '../expiry/expiry-queue';
import { recordPickup, recordReturn } from '../handoff/handoff-timeline';
import { ChatPublisher, ChatPushes } from '../messaging/chat-publisher';
import { findConversation } from '../messaging/messaging.repository';
import { addBookingLine } from '../messaging/system-messages';
import { PhotosService } from '../photos/photos.service';
import {
  findReview,
  markReviewRemoved,
  ratingSummary,
  resolveReviewReports,
  toReviewView,
} from '../reviews/reviews.repository';
import { BookingsError } from '../rpc/rpc-errors';
import {
  adminCounts,
  answersOfBooking,
  caseIds,
  handoffsOfBooking,
  lockMessage,
  lockReview,
  recentBookingIds,
  recordAdminAction,
  removeMessage,
  reportedMessages,
  reportedReviews,
  reportsAgainst,
  resolveMessageReports,
  type ReportRow,
} from './admin.repository';

const NOT_FOUND = (what: string) =>
  new BookingsError('NOT_FOUND', `${what} not found`);
const invalidState = (message: string) =>
  new BookingsError('INVALID_STATE', message);
const invalid = (field: string) =>
  new BookingsError('VALIDATION_FAILED', `Invalid fields: ${field}`);

/** A booking as an admin sees it: no caller's side. */
function adminView(row: BookingRow): AdminBookingView {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { role, itemBookable, ...view } = toView(row, '');
  return view;
}

function reportsOf(rows: ReportRow[]): AdminMessageReport['reports'] {
  return rows.map((r) => ({
    reporterId: r.reporterId,
    reason: r.reason,
    at: new Date(r.at).toISOString(),
  }));
}

/**
 * Bookings' part of the admin area (ADR-0031). The guard checked the role
 * and a recent sign-in; every decision goes through the same code as the
 * people's own actions (the state machine, `resolveClaim`) and is written
 * to `admin_actions` with its note, in the same transaction. Looking at a
 * case or a reported message shows what the people wrote unmasked, so the
 * look is logged too (A3).
 */
@Injectable()
export class AdminService {
  constructor(
    @Inject(DATA_SOURCE) private readonly dataSource: DataSource,
    private readonly photos: PhotosService,
    private readonly expiry: ExpiryQueue,
    private readonly chat: ChatPublisher,
  ) {}

  counts(): Promise<AdminQueueCounts> {
    return adminCounts(this.dataSource.manager);
  }

  async cases(kind: AdminCaseKind): Promise<AdminBookingView[]> {
    const tx = this.dataSource.manager;
    const ids = await caseIds(tx, kind);
    const rows = await Promise.all(ids.map((id) => findBooking(tx, id)));
    return rows.filter((r): r is BookingRow => r !== null).map(adminView);
  }

  async case(admin: AuthUser, bookingId: string): Promise<AdminCaseView> {
    return this.dataSource.transaction(async (tx) => {
      const booking = await findBooking(tx, bookingId);
      if (!booking) throw NOT_FOUND('Booking');
      await recordAdminAction(tx, {
        adminId: admin.userId,
        action: 'VIEW_CASE',
        targetId: booking.id,
        note: null,
      });
      return this.caseView(tx, booking);
    });
  }

  /**
   * Settles a handoff nobody could confirm (ADR-0026, A4/A5): a pickup
   * happened or didn't (`EXPIRED NO_HANDOFF`, a full refund); a return
   * happened (the claim window opens from now). Both are told why.
   */
  async decideHandoff(
    admin: AuthUser,
    bookingId: string,
    decision: HandoffDecision,
    rawNote: string,
    correlationId: string,
    now = new Date(),
  ): Promise<AdminCaseView> {
    const note = adminNote(rawNote);
    if (!note) throw invalid('note');
    const cause: Cause = { correlationId };
    const pushes = new ChatPushes();
    const { view, booking } = await this.dataSource.transaction(async (tx) => {
      const row = await lockBooking(tx, bookingId);
      if (!row) throw NOT_FOUND('Booking');
      const reason = row.review_reason;
      if (!reason) throw invalidState('This booking is not under review');
      let after: BookingRow;
      if (reason === 'PICKUP_UNCONFIRMED') {
        if (decision === 'PICKED_UP') {
          after = await recordPickup(
            tx,
            row,
            'ADMIN',
            null,
            null,
            now,
            cause,
            pushes,
          );
        } else if (decision === 'NO_HANDOFF') {
          after = await moveBooking(
            tx,
            row,
            { to: 'EXPIRED', reason: 'NO_HANDOFF' },
            cause,
            pushes,
            now,
          );
        } else {
          throw invalid('decision');
        }
      } else {
        if (decision !== 'RETURNED') throw invalid('decision');
        after = await recordReturn(
          tx,
          row,
          'ADMIN',
          null,
          null,
          now,
          cause,
          pushes,
        );
      }
      await addBookingLine(tx, row, 'ADMIN_DECIDED', pushes);
      await addToOutbox(
        tx,
        createEnvelope(
          BookingReviewResolvedV1,
          { ...toSnapshot(row), reason, decision, note },
          cause,
        ),
      );
      await recordAdminAction(tx, {
        adminId: admin.userId,
        action: `HANDOFF_${decision}`,
        targetId: row.id,
        note,
      });
      return { view: await this.caseView(tx, after), booking: after };
    });
    if (booking.handoff_due_at) {
      await this.expiry.checkAt(booking.id, booking.handoff_due_at);
    }
    await this.chat.flush(pushes);
    return view;
  }

  /**
   * Decides a damage claim (ADR-0028): `awardCents` of the deposit to the
   * lender, the rest back; Payments settles from `booking.completed`.
   */
  async decideDispute(
    admin: AuthUser,
    bookingId: string,
    awardCents: number,
    rawNote: string,
    correlationId: string,
  ): Promise<AdminCaseView> {
    const note = adminNote(rawNote);
    if (!note) throw invalid('note');
    const pushes = new ChatPushes();
    const view = await this.dataSource.transaction(async (tx) => {
      const row = await lockBooking(tx, bookingId);
      if (!row) throw NOT_FOUND('Booking');
      if (row.status !== 'DISPUTED') {
        throw invalidState('This booking has no open dispute');
      }
      const claim = await findClaim(tx, row.id);
      if (!claim) throw NOT_FOUND('Claim');
      if (
        !Number.isInteger(awardCents) ||
        awardCents < 0 ||
        awardCents > claim.amount_cents
      ) {
        throw invalid('awardCents');
      }
      const { booking } = await resolveClaim(
        tx,
        row,
        claim,
        'ADMIN',
        awardCents,
        { correlationId },
        pushes,
      );
      await recordAdminAction(tx, {
        adminId: admin.userId,
        action: 'DISPUTE_DECIDED',
        targetId: row.id,
        note: `${awardCents} cents to the lender. ${note}`,
      });
      return this.caseView(tx, booking);
    });
    await this.chat.flush(pushes);
    return view;
  }

  async messageReports(admin: AuthUser): Promise<AdminMessageReport[]> {
    return this.dataSource.transaction(async (tx) => {
      const rows = await reportedMessages(tx);
      for (const row of rows) {
        await recordAdminAction(tx, {
          adminId: admin.userId,
          action: 'VIEW_MESSAGE',
          targetId: row.message_id,
          note: null,
        });
      }
      return rows.map((row) => ({
        messageId: row.message_id,
        conversationId: row.conversation_id,
        itemId: row.item_id,
        itemTitle: row.item_title,
        senderId: row.sender_id,
        senderName: row.sender_name,
        text: row.deleted || row.removed_at ? null : row.body,
        sentAt: row.created_at.toISOString(),
        reports: reportsOf(row.reports),
      }));
    });
  }

  /** Dismisses the reports, or removes the message's text (sender told why). */
  async decideMessageReport(
    admin: AuthUser,
    messageId: string,
    action: ReportAction,
    rawNote: string,
    correlationId: string,
  ): Promise<void> {
    const note = adminNote(rawNote);
    if (!note) throw invalid('note');
    const pushes = new ChatPushes();
    await this.dataSource.transaction(async (tx) => {
      const message = await lockMessage(tx, messageId);
      if (!message) throw NOT_FOUND('Message');
      const open = await resolveMessageReports(tx, message.id, action);
      if (open === 0) throw invalidState('This message has no open reports');
      if (action === 'REMOVE' && !message.removed_at && !message.deleted) {
        await removeMessage(tx, message.id);
        pushes.message(message.id);
        const conversation = await findConversation(
          tx,
          message.conversation_id,
        );
        if (message.sender_id && conversation) {
          await addToOutbox(
            tx,
            createEnvelope(
              MessageRemovedV1,
              {
                messageId: message.id,
                conversationId: conversation.id,
                itemId: conversation.item_id,
                itemTitle: conversation.item_title,
                senderId: message.sender_id,
                note,
              },
              { correlationId },
            ),
          );
        }
      }
      await recordAdminAction(tx, {
        adminId: admin.userId,
        action: `MESSAGE_${action}`,
        targetId: message.id,
        note,
      });
    });
    await this.chat.flush(pushes);
  }

  async reviewReports(): Promise<AdminReviewReport[]> {
    const tx = this.dataSource.manager;
    const rows = await reportedReviews(tx);
    const out: AdminReviewReport[] = [];
    for (const row of rows) {
      const review = await findReview(tx, row.review_id);
      if (!review) continue;
      out.push({
        review: toReviewView(review),
        subjectId: review.subject_id,
        reports: reportsOf(row.reports),
      });
    }
    return out;
  }

  /** Dismisses the reports, or takes the review down (writer told why). */
  async decideReviewReport(
    admin: AuthUser,
    reviewId: string,
    action: ReportAction,
    rawNote: string,
    correlationId: string,
  ): Promise<void> {
    const note = adminNote(rawNote);
    if (!note) throw invalid('note');
    await this.dataSource.transaction(async (tx) => {
      if (!(await lockReview(tx, reviewId))) throw NOT_FOUND('Review');
      const open = await resolveReviewReports(tx, reviewId, action);
      if (open === 0) throw invalidState('This review has no open reports');
      if (action === 'REMOVE' && (await markReviewRemoved(tx, reviewId))) {
        const review = await findReview(tx, reviewId);
        if (review) {
          await addToOutbox(
            tx,
            createEnvelope(
              ReviewRemovedV1,
              {
                reviewId,
                bookingId: review.booking_id,
                authorId: review.author_id,
                subjectId: review.subject_id,
                itemTitle: review.item_title,
                note,
                subject: await ratingSummary(tx, review.subject_id),
              },
              { correlationId },
            ),
          );
        }
      }
      await recordAdminAction(tx, {
        adminId: admin.userId,
        action: `REVIEW_${action}`,
        targetId: reviewId,
        note,
      });
    });
  }

  async user(userId: string): Promise<AdminUserBookings> {
    const tx = this.dataSource.manager;
    const ids = await recentBookingIds(tx, userId, 20);
    const rows = await Promise.all(ids.map((id) => findBooking(tx, id)));
    const against = await reportsAgainst(tx, userId);
    return {
      userId,
      bookings: rows.filter((r): r is BookingRow => r !== null).map(adminView),
      messageReportsAgainst: against.messages,
      reviewReportsAgainst: against.reviews,
    };
  }

  private async caseView(
    tx: EntityManager,
    booking: BookingRow,
  ): Promise<AdminCaseView> {
    const [answers, handoffs, claim, photos] = await Promise.all([
      answersOfBooking(tx, booking.id),
      handoffsOfBooking(tx, booking.id),
      findClaim(tx, booking.id),
      this.photos.forAdmin(tx, booking),
    ]);
    const phases = [...new Set(answers.map((a) => a.phase))];
    return {
      booking: adminView(booking),
      answers: phases.map((phase) => ({
        phase,
        lender:
          answers.find(
            (a) => a.phase === phase && a.user_id === booking.lender_id,
          )?.answer ?? null,
        renter:
          answers.find(
            (a) => a.phase === phase && a.user_id === booking.renter_id,
          )?.answer ?? null,
      })),
      handoffs: handoffs.map((h) => ({
        phase: h.phase,
        method: h.method,
        at: h.at.toISOString(),
      })),
      claim: claim ? toClaimView(claim) : null,
      photos,
    };
  }
}
