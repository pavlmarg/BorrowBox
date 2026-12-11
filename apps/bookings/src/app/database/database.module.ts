import { CreateOutboxTables1759140000000 } from '@borrowbox/outbox';
import { DatabaseModule } from '@borrowbox/service-kit';
import { BookingsInitial1761200000000 } from './migrations/1761200000000-bookings-initial';
import { BookingsMessaging1761400000000 } from './migrations/1761400000000-bookings-messaging';
import { BookingsPayments1762600000000 } from './migrations/1762600000000-bookings-payments';
import { BookingsUserPhotos1763100000000 } from './migrations/1763100000000-bookings-user-photos';
import { BookingsHandoff1763300000000 } from './migrations/1763300000000-bookings-handoff';
import { BookingsConditionPhotos1763400000000 } from './migrations/1763400000000-bookings-condition-photos';
import { BookingsClaims1763500000000 } from './migrations/1763500000000-bookings-claims';
import { BookingsTrust1764000000000 } from './migrations/1764000000000-bookings-trust';

export const MIGRATIONS = [
  CreateOutboxTables1759140000000,
  BookingsInitial1761200000000,
  BookingsMessaging1761400000000,
  BookingsPayments1762600000000,
  BookingsUserPhotos1763100000000,
  BookingsHandoff1763300000000,
  BookingsConditionPhotos1763400000000,
  BookingsClaims1763500000000,
  BookingsTrust1764000000000,
];

/** Bookings' DataSource as `DATA_SOURCE` (from `@borrowbox/service-kit`). */
export const BookingsDatabaseModule = DatabaseModule.forRoot(MIGRATIONS);
