import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '@borrowbox/auth';
import { BookingsRpc } from '@borrowbox/contracts';
import { ApiErrorResponse } from '../api.dto';
import {
  BookingReviewsResponse,
  ReviewResponse,
  TrustSignalsResponse,
  UserReviewsResponse,
} from '../bookings/bookings.api';
import { BookingsClient } from '../bookings/bookings.client';
import { UuidParam } from '../http/params';
import { MessageRateLimit, ReportRateLimit } from '../http/rate-limits';
import { AccessToken, CorrelationId } from '../http/request-context';
import {
  ReplyToReviewBody,
  ReportReviewBody,
  ReviewsPageQuery,
  WriteReviewBody,
} from './reviews.api';

/**
 * Reviewing a completed booking (ADR-0030): one review each way within
 * 14 days, hidden until both wrote theirs or the window closes; one public
 * reply; reports for the admin area (ADR-0031).
 */
@ApiTags('reviews')
@ApiBearerAuth()
@ApiResponse({
  status: 400,
  type: ApiErrorResponse,
  description: 'VALIDATION_FAILED',
})
@ApiResponse({
  status: 401,
  type: ApiErrorResponse,
  description: 'UNAUTHENTICATED',
})
@ApiResponse({ status: 404, type: ApiErrorResponse, description: 'NOT_FOUND' })
@UseGuards(JwtAuthGuard)
@Controller()
export class ReviewsController {
  constructor(private readonly bookings: BookingsClient) {}

  @Get('bookings/:bookingId/reviews')
  @ApiOperation({ summary: 'Reviewing one of my bookings: mine and theirs' })
  @ApiOkResponse({ type: BookingReviewsResponse })
  ofBooking(
    @UuidParam('bookingId') bookingId: string,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<BookingReviewsResponse> {
    return this.bookings.call(
      BookingsRpc.reviewsOfBooking,
      { bookingId },
      { accessToken, correlationId },
    );
  }

  @Post('bookings/:bookingId/reviews')
  @MessageRateLimit()
  @ApiOperation({
    summary: 'Review the other person of a completed booking',
    description:
      'Once, within 14 days of completion; hidden until both reviewed or the window closes.',
  })
  @ApiCreatedResponse({ type: BookingReviewsResponse })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponse,
    description: 'REVIEW_UNAVAILABLE (not completed, window closed, or done)',
  })
  write(
    @UuidParam('bookingId') bookingId: string,
    @Body() body: WriteReviewBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<BookingReviewsResponse> {
    return this.bookings.call(
      BookingsRpc.reviewWrite,
      { bookingId, rating: body.rating, text: body.text },
      { accessToken, correlationId },
    );
  }

  @Post('reviews/:reviewId/reply')
  @HttpCode(HttpStatus.OK)
  @MessageRateLimit()
  @ApiOperation({ summary: 'Reply publicly to a review about me, once' })
  @ApiOkResponse({ type: ReviewResponse })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponse,
    description: 'REVIEW_UNAVAILABLE (already replied)',
  })
  reply(
    @UuidParam('reviewId') reviewId: string,
    @Body() body: ReplyToReviewBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<ReviewResponse> {
    return this.bookings.call(
      BookingsRpc.reviewReply,
      { reviewId, reply: body.reply },
      { accessToken, correlationId },
    );
  }

  @Post('reviews/:reviewId/report')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ReportRateLimit()
  @ApiOperation({ summary: 'Report a public review to the BorrowBox team' })
  @ApiNoContentResponse({ description: 'Reported (again: no change)' })
  async report(
    @UuidParam('reviewId') reviewId: string,
    @Body() body: ReportReviewBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<void> {
    await this.bookings.call(
      BookingsRpc.reviewReport,
      { reviewId, reason: body.reason },
      { accessToken, correlationId },
    );
  }
}

/** Public: someone's reviews and trust signals, like their profile (R7). */
@ApiTags('people')
@ApiResponse({
  status: 400,
  type: ApiErrorResponse,
  description: 'VALIDATION_FAILED',
})
@Controller('users')
export class UserReviewsController {
  constructor(private readonly bookings: BookingsClient) {}

  @Get(':userId/reviews')
  @ApiOperation({
    summary: 'Someone’s public reviews, newest first',
    description: 'Empty for unknown or deleted accounts.',
  })
  @ApiOkResponse({ type: UserReviewsResponse })
  reviews(
    @UuidParam('userId') userId: string,
    @Query() query: ReviewsPageQuery,
    @CorrelationId() correlationId: string,
  ): Promise<UserReviewsResponse> {
    return this.bookings.call(
      BookingsRpc.userReviews,
      { userId, cursor: query.cursor, limit: query.limit },
      { correlationId },
    );
  }

  @Get(':userId/trust')
  @ApiOperation({
    summary: 'What helps decide whether to trust someone',
    description:
      'Stars, completed rentals, verified email and ID: signals, not a score (ADR-0030).',
  })
  @ApiOkResponse({ type: TrustSignalsResponse })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND (deleted account)',
  })
  trust(
    @UuidParam('userId') userId: string,
    @CorrelationId() correlationId: string,
  ): Promise<TrustSignalsResponse> {
    return this.bookings.call(
      BookingsRpc.trustSignals,
      { userId },
      { correlationId },
    );
  }
}
