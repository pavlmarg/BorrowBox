import type { ProfilePhotoUrls } from '../identity/photos';
/**
 * Gateway → Catalog request/response contracts (NestJS TCP, ADR-0005).
 *
 * Plain types only: requests are validated with class-validator in the
 * gateway (HTTP) and again in Catalog (RPC). The caller is identified from
 * `RpcRequest.accessToken`, never from ids in `data`; ownership is checked
 * inside Catalog.
 */
import type { ItemCategory } from './categories';
import type {
  CategoryCountsRequest,
  CategoryCountsResponse,
  FeaturedItemsRequest,
  FeaturedItemsResponse,
  GeoPoint,
  ItemPricing,
  OwnItem,
  PhotoView,
  PublicItemDetail,
  SearchItemsRequest,
  SearchItemsResponse,
  SimilarItemsResponse,
  SuggestItemsRequest,
  SuggestItemsResponse,
} from './items';
import type {
  LenderItemsRequest,
  LenderItemsResponse,
  SuggestPeopleRequest,
  SuggestPeopleResponse,
} from './people';
import type {
  AdminItemReportsResponse,
  AdminRemovedItemsResponse,
  DecideItemReportRequest,
  ReportItemRequest,
  RestoreItemRequest,
} from './reports';
import type { PhotoContentType } from './validation';

/** Carried in `RpcErrorBody.code` (see `../rpc/rpc.ts`). */
export type CatalogErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  /**
   * Unknown item or photo, and also someone else's item where only its owner
   * may act (or a draft), so we never confirm that it exists.
   */
  | 'NOT_FOUND'
  /** Publishing needs a location and at least one processed photo. */
  | 'NOT_PUBLISHABLE'
  /** The item already has the maximum number of photos. */
  | 'PHOTO_LIMIT_REACHED'
  /** The lender already has `ITEM_FREE_LIMIT` items (drafts included). */
  | 'ITEM_LIMIT_REACHED'
  /** The action doesn't fit the item's status, e.g. pausing a draft. */
  | 'INVALID_STATE'
  /** Publishing or unpausing needs a verified email (`UserProfile.emailVerified`). */
  | 'EMAIL_NOT_VERIFIED'
  /** Reporting one's own item. */
  | 'OWN_ITEM'
  /** Admin calls (ADR-0031): not an admin, or signed in too long ago. */
  | 'FORBIDDEN'
  | 'REAUTHENTICATION_REQUIRED'
  /** Unexpected failure; details are only in Catalog's logs. */
  | 'INTERNAL';

// --- Requests ---------------------------------------------------------------

export interface ItemRef {
  itemId: string;
}

export interface CreateItemRequest {
  /**
   * A new random UUID chosen by the client (`crypto.randomUUID()`), once per
   * item. Sending the same create again returns the existing item instead of
   * making a second one, so retrying after a lost response is safe.
   */
  itemId: string;
  title: string;
  /** Defaults to an empty description. */
  description?: string;
  category: ItemCategory;
  pricing: ItemPricing;
  depositCents: number;
  /** Hours; omitted or null = no limit (see `isValidRentalLimits`). */
  minRentalHours?: number | null;
  maxRentalHours?: number | null;
}

/** Only the fields present change; null clears a rental limit. */
export interface UpdateItemRequest extends ItemRef {
  title?: string;
  description?: string;
  category?: ItemCategory;
  pricing?: ItemPricing;
  depositCents?: number;
  minRentalHours?: number | null;
  maxRentalHours?: number | null;
}

/** The exact point the lender dropped; Catalog derives the fuzzed one (ADR-0007). */
export interface SetItemLocationRequest extends ItemRef {
  location: GeoPoint;
}

export interface CreatePhotoUploadRequest extends ItemRef {
  contentType: PhotoContentType;
  sizeBytes: number;
}

/** Where the browser uploads the file (ADR-0009). */
export interface PhotoUpload {
  photoId: string;
  /** Presigned `PUT` URL; valid until `expiresAt`. */
  uploadUrl: string;
  /** Headers the upload must send exactly (e.g. Content-Type). */
  uploadHeaders: Record<string, string>;
  /** ISO-8601. */
  expiresAt: string;
}

export interface PhotoRef extends ItemRef {
  photoId: string;
}

/** Every photo of the item, in the new order. */
export interface ReorderPhotosRequest extends ItemRef {
  photoIds: string[];
}

/** Catalog's part of `GET /me/export`: the caller's own items, exact location included. */
export interface CatalogDataExport {
  exportedAt: string;
  /**
   * Catalog's copy of the caller's name, profile photo and bio (kept from
   * Identity's events, shown on their items), or null if Catalog hasn't
   * received it.
   */
  lenderProfile: {
    displayName: string;
    photo: ProfilePhotoUrls | null;
    bio: string | null;
    updatedAt: string;
  } | null;
  /** When Catalog learned the email was verified (publishing needs it), or null. */
  emailVerifiedAt: string | null;
  items: OwnItem[];
  /** Listings the caller reported (ADR-0031). */
  itemReports: Array<{
    itemId: string;
    reason: string;
    details: string | null;
    at: string;
  }>;
}

// --- Patterns ---------------------------------------------------------------

export const CatalogRpc = {
  // Public (no token needed).
  search: 'catalog.items.search',
  suggest: 'catalog.items.suggest',
  getPublic: 'catalog.items.public.get',
  similar: 'catalog.items.similar',
  featured: 'catalog.items.featured',
  categoryCounts: 'catalog.items.categories.count',
  suggestPeople: 'catalog.people.suggest',
  lenderItems: 'catalog.lenders.items',
  // The caller's own items.
  create: 'catalog.items.create',
  update: 'catalog.items.update',
  setLocation: 'catalog.items.location.set',
  publish: 'catalog.items.publish',
  pause: 'catalog.items.pause',
  unpause: 'catalog.items.unpause',
  delete: 'catalog.items.delete',
  getOwn: 'catalog.items.own.get',
  listMine: 'catalog.items.own.list',
  // Photos of the caller's own items.
  createPhotoUpload: 'catalog.photos.upload.create',
  confirmPhoto: 'catalog.photos.confirm',
  deletePhoto: 'catalog.photos.delete',
  reorderPhotos: 'catalog.photos.reorder',
  // Reporting someone's listing (ADR-0031).
  report: 'catalog.items.report',
  // GDPR.
  exportMe: 'catalog.me.export',
  // The admin area (ADR-0031).
  adminItemReports: 'catalog.admin.reports.list',
  adminDecideItemReport: 'catalog.admin.reports.decide',
  adminRemovedItems: 'catalog.admin.items.removed',
  adminRestoreItem: 'catalog.admin.items.restore',
} as const;

/** Pattern → request/response types, for typed clients and handlers. */
export interface CatalogRpcContract {
  [CatalogRpc.search]: {
    request: SearchItemsRequest;
    response: SearchItemsResponse;
  };
  [CatalogRpc.suggest]: {
    request: SuggestItemsRequest;
    response: SuggestItemsResponse;
  };
  [CatalogRpc.getPublic]: { request: ItemRef; response: PublicItemDetail };
  [CatalogRpc.similar]: { request: ItemRef; response: SimilarItemsResponse };
  [CatalogRpc.categoryCounts]: {
    request: CategoryCountsRequest;
    response: CategoryCountsResponse;
  };
  [CatalogRpc.featured]: {
    request: FeaturedItemsRequest;
    response: FeaturedItemsResponse;
  };
  [CatalogRpc.suggestPeople]: {
    request: SuggestPeopleRequest;
    response: SuggestPeopleResponse;
  };
  [CatalogRpc.lenderItems]: {
    request: LenderItemsRequest;
    response: LenderItemsResponse;
  };
  [CatalogRpc.create]: { request: CreateItemRequest; response: OwnItem };
  [CatalogRpc.update]: { request: UpdateItemRequest; response: OwnItem };
  [CatalogRpc.setLocation]: {
    request: SetItemLocationRequest;
    response: OwnItem;
  };
  [CatalogRpc.publish]: { request: ItemRef; response: OwnItem };
  [CatalogRpc.pause]: { request: ItemRef; response: OwnItem };
  [CatalogRpc.unpause]: { request: ItemRef; response: OwnItem };
  [CatalogRpc.delete]: { request: ItemRef; response: void };
  [CatalogRpc.getOwn]: { request: ItemRef; response: OwnItem };
  [CatalogRpc.listMine]: {
    request: Record<string, never>;
    response: OwnItem[];
  };
  [CatalogRpc.createPhotoUpload]: {
    request: CreatePhotoUploadRequest;
    response: PhotoUpload;
  };
  [CatalogRpc.confirmPhoto]: { request: PhotoRef; response: PhotoView };
  [CatalogRpc.deletePhoto]: { request: PhotoRef; response: void };
  [CatalogRpc.reorderPhotos]: {
    request: ReorderPhotosRequest;
    response: PhotoView[];
  };
  [CatalogRpc.exportMe]: {
    request: Record<string, never>;
    response: CatalogDataExport;
  };
  /** Repeating a report changes nothing; OWN_ITEM for one's own. */
  [CatalogRpc.report]: { request: ReportItemRequest; response: void };
  [CatalogRpc.adminItemReports]: {
    request: Record<string, never>;
    response: AdminItemReportsResponse;
  };
  [CatalogRpc.adminDecideItemReport]: {
    request: DecideItemReportRequest;
    response: void;
  };
  [CatalogRpc.adminRemovedItems]: {
    request: Record<string, never>;
    response: AdminRemovedItemsResponse;
  };
  [CatalogRpc.adminRestoreItem]: {
    request: RestoreItemRequest;
    response: void;
  };
}

export type CatalogRpcPattern = keyof CatalogRpcContract;
