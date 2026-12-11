import type { DataSource } from 'typeorm';
import { CreateOutboxTables1759140000000 } from '@borrowbox/outbox';
import {
  DatabaseModule,
  createServiceDataSource,
} from '@borrowbox/service-kit';
import { CatalogInitial1759800000000 } from './migrations/1759800000000-catalog-initial';
import { CatalogPhotoPipeline1759900000000 } from './migrations/1759900000000-catalog-photo-pipeline';
import { CatalogRentalLimitsVerifiedLenders1761100000000 } from './migrations/1761100000000-catalog-rental-limits-verified-lenders';
import { CatalogItemBookings1761300000000 } from './migrations/1761300000000-catalog-item-bookings';
import { CatalogLenderPhotos1763100000000 } from './migrations/1763100000000-catalog-lender-photos';
import { CatalogLenderBio1763200000000 } from './migrations/1763200000000-catalog-lender-bio';
import { CatalogTrust1764000000000 } from './migrations/1764000000000-catalog-trust';

export const MIGRATIONS = [
  CreateOutboxTables1759140000000,
  CatalogInitial1759800000000,
  CatalogPhotoPipeline1759900000000,
  CatalogRentalLimitsVerifiedLenders1761100000000,
  CatalogItemBookings1761300000000,
  CatalogLenderPhotos1763100000000,
  CatalogLenderBio1763200000000,
  CatalogTrust1764000000000,
];

export function createCatalogDataSource(url: string): DataSource {
  return createServiceDataSource(url, MIGRATIONS);
}

/** Catalog's DataSource as `DATA_SOURCE` (from `@borrowbox/service-kit`). */
export const CatalogDatabaseModule = DatabaseModule.forRoot(MIGRATIONS);
