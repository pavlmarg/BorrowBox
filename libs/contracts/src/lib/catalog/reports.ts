import type { AdminNoteRequest, ReportAction } from '../admin/admin';
import type { ItemStatus, PhotoUrls } from './items';

/**
 * Reported listings (ADR-0031): anyone signed in may report an item they
 * don't own, once; an admin dismisses the reports or removes the listing
 * (status `REMOVED`: hidden, frozen, open bookings cancelled), and may
 * restore it later (back to `PAUSED`, for its lender to decide).
 */

export const ITEM_REPORT_REASONS = [
  'PROHIBITED',
  'SCAM',
  'MISLEADING',
  'OFFENSIVE',
  'OTHER',
] as const;
export type ItemReportReason = (typeof ITEM_REPORT_REASONS)[number];

export const ITEM_REPORT_DETAILS_MAX_LENGTH = 500;

export interface ReportItemRequest {
  itemId: string;
  reason: ItemReportReason;
  /** Optional words for the admin; no contact details. */
  details?: string;
}

/** A reported item with its open reports, oldest first. */
export interface AdminItemReport {
  item: {
    id: string;
    title: string;
    description: string;
    status: ItemStatus;
    lenderId: string;
    lenderName: string | null;
    coverPhoto: PhotoUrls | null;
  };
  reports: Array<{
    reporterId: string;
    reason: ItemReportReason;
    details: string | null;
    at: string;
  }>;
}

export interface AdminItemReportsResponse {
  reports: AdminItemReport[];
}

export interface DecideItemReportRequest extends AdminNoteRequest {
  itemId: string;
  action: ReportAction;
}

export interface RestoreItemRequest extends AdminNoteRequest {
  itemId: string;
}

/** Items an admin removed, newest first, to restore one if it was a mistake. */
export interface AdminRemovedItemsResponse {
  items: Array<{
    id: string;
    title: string;
    lenderId: string;
    removedAt: string;
  }>;
}
