import { Global, Module } from '@nestjs/common';
import { BookingExpiry } from './booking-expiry';
import { ExpiryQueue } from './expiry-queue';
import { ExpiryWorker } from './expiry-worker';
import { ReviewSweeper } from '../reviews/review-sweeper';

/** Request and payment-less expiry (ADR-0015). Global so commands can schedule checks. */
@Global()
@Module({
  providers: [ExpiryQueue, BookingExpiry, ExpiryWorker, ReviewSweeper],
  exports: [ExpiryQueue, BookingExpiry, ReviewSweeper],
})
export class ExpiryModule {}
