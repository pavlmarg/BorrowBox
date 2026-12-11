import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  REPORT_REASONS,
  REVIEW_LIST_LIMIT_MAX,
  REVIEW_RATING_MAX,
  REVIEW_RATING_MIN,
  REVIEW_REPLY_MAX_LENGTH,
  REVIEW_TEXT_MAX_LENGTH,
  type ReplyToReviewRequest,
  type ReportReason,
  type ReportReviewRequest,
  type TrustSignalsRequest,
  type UserReviewsRequest,
  type WriteReviewRequest,
} from '@borrowbox/contracts';

/** Shape only; the text rules (contact details) in ReviewsService. */
export class WriteReviewDto implements WriteReviewRequest {
  @IsUUID()
  bookingId!: string;

  @IsInt()
  @Min(REVIEW_RATING_MIN)
  @Max(REVIEW_RATING_MAX)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(REVIEW_TEXT_MAX_LENGTH + 100)
  text?: string;
}

export class ReplyToReviewDto implements ReplyToReviewRequest {
  @IsUUID()
  reviewId!: string;

  @IsString()
  @MaxLength(REVIEW_REPLY_MAX_LENGTH + 100)
  reply!: string;
}

export class ReportReviewDto implements ReportReviewRequest {
  @IsUUID()
  reviewId!: string;

  @IsIn(REPORT_REASONS)
  reason!: ReportReason;
}

export class UserReviewsDto implements UserReviewsRequest {
  @IsUUID()
  userId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(REVIEW_LIST_LIMIT_MAX)
  limit?: number;
}

export class TrustSignalsDto implements TrustSignalsRequest {
  @IsUUID()
  userId!: string;
}
