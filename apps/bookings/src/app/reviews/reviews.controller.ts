import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { CurrentUser, RpcJwtAuthGuard, type AuthUser } from '@borrowbox/auth';
import {
  BookingsRpc,
  type BookingReviewsView,
  type ReviewView,
  type TrustSignals,
  type UserReviewsResponse,
} from '@borrowbox/contracts';
import { CorrelationIdPipe } from '@borrowbox/service-kit';
import { BookingRefDto } from '../bookings/bookings.dto';
import {
  ReplyToReviewDto,
  ReportReviewDto,
  TrustSignalsDto,
  UserReviewsDto,
  WriteReviewDto,
} from './reviews.dto';
import { ReviewsService } from './reviews.service';

/** Reviewing one's bookings (ADR-0030): the caller from the token only. */
@Controller()
@UseGuards(RpcJwtAuthGuard)
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @MessagePattern(BookingsRpc.reviewsOfBooking)
  ofBooking(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: BookingRefDto,
  ): Promise<BookingReviewsView> {
    return this.reviews.ofBooking(user, dto.bookingId);
  }

  @MessagePattern(BookingsRpc.reviewWrite)
  write(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: WriteReviewDto,
    @Payload('correlationId', CorrelationIdPipe) correlationId: string,
  ): Promise<BookingReviewsView> {
    return this.reviews.write(user, dto, correlationId);
  }

  @MessagePattern(BookingsRpc.reviewReply)
  reply(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: ReplyToReviewDto,
  ): Promise<ReviewView> {
    return this.reviews.reply(user, dto);
  }

  @MessagePattern(BookingsRpc.reviewReport)
  report(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: ReportReviewDto,
  ): Promise<void> {
    return this.reviews.report(user, dto);
  }
}

/** Anyone's public reviews and trust signals, also for signed-out visitors. */
@Controller()
export class PublicReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @MessagePattern(BookingsRpc.userReviews)
  ofUser(@Payload('data') dto: UserReviewsDto): Promise<UserReviewsResponse> {
    return this.reviews.ofUser(dto);
  }

  @MessagePattern(BookingsRpc.trustSignals)
  trust(@Payload('data') dto: TrustSignalsDto): Promise<TrustSignals> {
    return this.reviews.trust(dto.userId);
  }
}
