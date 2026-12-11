import { Module } from '@nestjs/common';
import { ReviewEventsConsumer } from './review-events.consumer';
import { UserEventsConsumer } from './user-events.consumer';

/** The lender read model, kept from Identity's user events and Bookings' reviews. */
@Module({ providers: [UserEventsConsumer, ReviewEventsConsumer] })
export class LendersModule {}
