import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import type { AuthUser } from '@borrowbox/auth';
import {
  ratingAverage,
  REVIEW_LIST_LIMIT_DEFAULT,
  REVIEW_REPLY_MAX_LENGTH,
  REVIEW_TEXT_MAX_LENGTH,
  reviewTextProblem,
  type BookingReviewsView,
  type ReviewView,
  type TrustSignals,
  type UserReviewsResponse,
} from '@borrowbox/contracts';
import { DATA_SOURCE } from '@borrowbox/service-kit';
import { decodeListCursor, encodeListCursor } from '../bookings/list-cursor';
import {
  findBooking,
  lockBooking,
  type BookingRow,
} from '../bookings/bookings.repository';
import { findClaim } from '../claims/claims.repository';
import {
  findUser,
  isGone,
  isIdVerified,
} from '../read-models/users.repository';
import { BookingsError } from '../rpc/rpc-errors';
import { publishBookingReviews } from './review-window';
import type {
  ReplyToReviewDto,
  ReportReviewDto,
  UserReviewsDto,
  WriteReviewDto,
} from './reviews.dto';
import {
  findReview,
  findReviewWindow,
  insertReview,
  insertReviewReport,
  listPublicReviews,
  ratingSummary,
  reviewsOfBooking,
  setReply,
  toReviewView,
  type ReviewRow,
  type ReviewWindowRow,
} from './reviews.repository';

const NOT_FOUND = () => new BookingsError('NOT_FOUND', 'Booking not found');
const REVIEW_NOT_FOUND = () =>
  new BookingsError('NOT_FOUND', 'Review not found');
const UNAVAILABLE = (message: string) =>
  new BookingsError('REVIEW_UNAVAILABLE', message);
const invalid = (field: string) =>
  new BookingsError('VALIDATION_FAILED', `Invalid fields: ${field}`);

/**
 * Reviews and trust signals (ADR-0030). Writing locks the booking's row,
 * so the second review and its publishing can't race the first.
 */
@Injectable()
export class ReviewsService {
  constructor(@Inject(DATA_SOURCE) private readonly dataSource: DataSource) {}

  /** The caller's view of reviewing one of their bookings. */
  async ofBooking(
    user: AuthUser,
    bookingId: string,
    now = new Date(),
  ): Promise<BookingReviewsView> {
    const tx = this.dataSource.manager;
    const booking = await findBooking(tx, bookingId);
    if (!booking || !isParty(booking, user.userId)) throw NOT_FOUND();
    return this.view(tx, booking, user.userId, now);
  }

  /**
   * Writes the caller's review. Hidden until the other writes theirs (then
   * both go public now) or the window closes (R3).
   */
  async write(
    user: AuthUser,
    dto: WriteReviewDto,
    correlationId: string,
    now = new Date(),
  ): Promise<BookingReviewsView> {
    const text = dto.text?.trim() || null;
    if (text && reviewTextProblem(text, REVIEW_TEXT_MAX_LENGTH)) {
      throw invalid('text');
    }
    return this.dataSource.transaction(async (tx) => {
      await this.assertActive(tx, user);
      const booking = await lockBooking(tx, dto.bookingId);
      if (!booking || !isParty(booking, user.userId)) throw NOT_FOUND();
      const window = await findReviewWindow(tx, booking.id);
      if (!isOpen(window, now)) {
        throw UNAVAILABLE('This booking can’t be reviewed now');
      }
      const reviews = await reviewsOfBooking(tx, booking.id);
      if (reviews.some((r) => r.author_id === user.userId)) {
        throw UNAVAILABLE('You already reviewed this booking');
      }
      const renter = booking.renter_id === user.userId;
      await insertReview(tx, {
        id: randomUUID(),
        bookingId: booking.id,
        authorId: user.userId,
        subjectId: renter ? booking.lender_id : booking.renter_id,
        authorRole: renter ? 'RENTER' : 'LENDER',
        rating: dto.rating,
        body: text,
        hadClaim: (await findClaim(tx, booking.id)) !== null,
      });
      // Both written: neither can answer the other's any more.
      if (reviews.length === 1) {
        await publishBookingReviews(tx, booking.id, now, { correlationId });
      }
      return this.view(tx, booking, user.userId, now);
    });
  }

  /** The reviewed person answers a public review, once. */
  async reply(user: AuthUser, dto: ReplyToReviewDto): Promise<ReviewView> {
    const reply = dto.reply.trim();
    if (!reply || reviewTextProblem(reply, REVIEW_REPLY_MAX_LENGTH)) {
      throw invalid('reply');
    }
    return this.dataSource.transaction(async (tx) => {
      await this.assertActive(tx, user);
      const [locked]: Array<{ id: string }> = await tx.query(
        `SELECT id FROM reviews WHERE id = $1 FOR UPDATE`,
        [dto.reviewId],
      );
      const review = locked ? await findReview(tx, locked.id) : null;
      if (
        !review ||
        review.subject_id !== user.userId ||
        !review.published_at ||
        review.removed_at
      ) {
        throw REVIEW_NOT_FOUND();
      }
      if (review.reply !== null) {
        throw UNAVAILABLE('You already replied to this review');
      }
      await setReply(tx, review.id, reply);
      return toReviewView((await findReview(tx, review.id)) as ReviewRow);
    });
  }

  /** Anyone signed in may report a public review, once (A9). */
  async report(user: AuthUser, dto: ReportReviewDto): Promise<void> {
    await this.dataSource.transaction(async (tx) => {
      await this.assertActive(tx, user);
      const review = await findReview(tx, dto.reviewId);
      if (!review || !review.published_at || review.removed_at) {
        throw REVIEW_NOT_FOUND();
      }
      await insertReviewReport(tx, review.id, user.userId, dto.reason);
    });
  }

  /** Public: the person's public reviews, newest first. */
  async ofUser(dto: UserReviewsDto): Promise<UserReviewsResponse> {
    const limit = dto.limit ?? REVIEW_LIST_LIMIT_DEFAULT;
    const cursor = dto.cursor ? decodeListCursor(dto.cursor) : null;
    if (dto.cursor && !cursor) throw invalid('cursor');
    const tx = this.dataSource.manager;
    const user = await findUser(tx, dto.userId);
    if (user?.deleted_at) return { reviews: [], nextCursor: null };
    const rows = await listPublicReviews(
      tx,
      dto.userId,
      limit + 1,
      cursor ? { at: cursor.createdAt, id: cursor.id } : null,
    );
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      reviews: page.map(toReviewView),
      nextCursor:
        rows.length > limit && last?.published_at
          ? encodeListCursor({ createdAt: last.published_at, id: last.id })
          : null,
    };
  }

  /** Public: what helps decide whether to trust the person (R7). */
  async trust(userId: string): Promise<TrustSignals> {
    const tx = this.dataSource.manager;
    const user = await findUser(tx, userId);
    if (user?.deleted_at) {
      throw new BookingsError('NOT_FOUND', 'Person not found');
    }
    const summary = await ratingSummary(tx, userId);
    const [{ n }]: Array<{ n: number }> = await tx.query(
      `SELECT count(*)::int AS n FROM bookings
        WHERE (renter_id = $1 OR lender_id = $1) AND status = 'COMPLETED'`,
      [userId],
    );
    return {
      userId,
      ratingAverage: ratingAverage(summary),
      ratingCount: summary.count,
      completedRentals: n,
      emailVerified: Boolean(user?.email_verified_at),
      idVerified: isIdVerified(user),
    };
  }

  private async view(
    tx: EntityManager,
    booking: BookingRow,
    userId: string,
    now: Date,
  ): Promise<BookingReviewsView> {
    const window = await findReviewWindow(tx, booking.id);
    const reviews = await reviewsOfBooking(tx, booking.id);
    const mine = reviews.find((r) => r.author_id === userId) ?? null;
    const theirs = reviews.find((r) => r.author_id !== userId) ?? null;
    return {
      bookingId: booking.id,
      canReview: !mine && isOpen(window, now),
      reviewUntil: window?.closes_at.toISOString() ?? null,
      mine: mine ? toReviewView(mine) : null,
      theirs:
        theirs && theirs.published_at && !theirs.removed_at
          ? toReviewView(theirs)
          : null,
      otherReviewed: theirs !== null,
    };
  }

  private async assertActive(tx: EntityManager, user: AuthUser): Promise<void> {
    if (isGone(await findUser(tx, user.userId))) {
      throw new BookingsError('UNAUTHENTICATED', 'Authentication required');
    }
  }
}

function isParty(booking: BookingRow, userId: string): boolean {
  return booking.renter_id === userId || booking.lender_id === userId;
}

function isOpen(window: ReviewWindowRow | null, now: Date): boolean {
  return Boolean(
    window && !window.closed_at && window.closes_at.getTime() > now.getTime(),
  );
}
