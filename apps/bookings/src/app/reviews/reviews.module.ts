import { Module } from '@nestjs/common';
import {
  PublicReviewsController,
  ReviewsController,
} from './reviews.controller';
import { ReviewsService } from './reviews.service';

/**
 * Reviews and trust signals (ADR-0030): a module of Bookings until its
 * event contracts settle (CLAUDE.md). The windows' timeline runs in the
 * expiry worker (`ReviewSweeper`).
 */
@Module({
  controllers: [ReviewsController, PublicReviewsController],
  providers: [ReviewsService],
})
export class ReviewsModule {}
