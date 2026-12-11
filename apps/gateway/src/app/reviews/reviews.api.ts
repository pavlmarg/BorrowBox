import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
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
  type ReportReason,
} from '@borrowbox/contracts';

// HTTP DTOs for reviews (ADR-0030): shape checked here; the window, the
// text rules (contact details) and who may write in Bookings.

export class WriteReviewBody {
  @ApiProperty({ minimum: REVIEW_RATING_MIN, maximum: REVIEW_RATING_MAX })
  @IsInt()
  @Min(REVIEW_RATING_MIN)
  @Max(REVIEW_RATING_MAX)
  rating!: number;

  @ApiPropertyOptional({
    maxLength: REVIEW_TEXT_MAX_LENGTH,
    description: 'No phone numbers, emails or links; final once sent',
  })
  @IsOptional()
  @IsString()
  @MaxLength(REVIEW_TEXT_MAX_LENGTH + 100)
  text?: string;
}

export class ReplyToReviewBody {
  @ApiProperty({ maxLength: REVIEW_REPLY_MAX_LENGTH })
  @IsString()
  @MaxLength(REVIEW_REPLY_MAX_LENGTH + 100)
  reply!: string;
}

export class ReportReviewBody {
  @ApiProperty({ enum: REPORT_REASONS, enumName: 'ReportReason' })
  @IsIn(REPORT_REASONS)
  reason!: ReportReason;
}

export class ReviewsPageQuery {
  @ApiPropertyOptional({ description: "The previous page's nextCursor" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: REVIEW_LIST_LIMIT_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(REVIEW_LIST_LIMIT_MAX)
  limit?: number;
}
