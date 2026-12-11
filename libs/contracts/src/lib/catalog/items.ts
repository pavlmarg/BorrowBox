import type { ProfilePhotoUrls } from '../identity/photos';
import type { ItemCategory } from './categories';

/**
 * Shapes shared by Catalog, the gateway and the PWA. Plain types only;
 * validation classes live in the gateway and Catalog.
 *
 * Location privacy (ADR-0007): only `OwnItem` (the owner's view) carries the
 * exact `location`. Public shapes carry `approximateLocation`, the fuzzed
 * point, and never a field that could hold the exact one.
 */

export const ITEM_STATUSES = [
  'DRAFT',
  'ACTIVE',
  'PAUSED',
  'DELETED',
  'REMOVED',
] as const;
/**
 * - `DRAFT`: being set up; not searchable.
 * - `ACTIVE`: published; searchable and bookable (Phase 3).
 * - `PAUSED`: hidden by the lender for a while.
 * - `DELETED`: removed; kept as a tombstone because bookings may reference it.
 * - `REMOVED`: taken down by an admin (ADR-0031): hidden, and its lender
 *   can only delete it; an admin may restore it (to `PAUSED`).
 */
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** WGS 84 degrees. */
export interface GeoPoint {
  lat: number;
  lng: number;
}

// --- Pricing (ADR-0010) -------------------------------------------------------

export const PRICE_UNITS = ['HOUR', 'DAY', 'WEEK', 'MONTH'] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

/**
 * A rate card in integer euro cents. Either `free` with no rates, or at
 * least one rate. A missing rate means that unit isn't offered. What a
 * booking costs (e.g. 9 days = 1 week + 2 days) is computed by Bookings.
 */
export interface ItemPricing {
  free: boolean;
  hourlyCents?: number;
  dailyCents?: number;
  weeklyCents?: number;
  monthlyCents?: number;
}

/** Which `ItemPricing` field holds each unit's rate. */
export const PRICE_FIELD = {
  HOUR: 'hourlyCents',
  DAY: 'dailyCents',
  WEEK: 'weeklyCents',
  MONTH: 'monthlyCents',
} as const satisfies Record<PriceUnit, keyof ItemPricing>;

// --- Photos (ADR-0009) --------------------------------------------------------

export const PHOTO_STATUSES = ['PENDING', 'READY', 'FAILED'] as const;
export type PhotoStatus = (typeof PHOTO_STATUSES)[number];

/** Processed versions of a photo (WebP), by width in pixels. */
export const PHOTO_VARIANTS = { small: 320, medium: 800, large: 1600 } as const;
export type PhotoUrls = Record<keyof typeof PHOTO_VARIANTS, string>;

/** A photo as its owner sees it, including ones still being processed. */
export interface PhotoView {
  id: string;
  status: PhotoStatus;
  /** 0-based display order; 0 is the cover. */
  position: number;
  /** Set once `READY`. */
  urls: PhotoUrls | null;
}

/** A processed photo as everyone else sees it. */
export interface PublicPhoto {
  id: string;
  urls: PhotoUrls;
}

// --- Item views -----------------------------------------------------------------

export interface LenderSummary {
  id: string;
  displayName: string;
  /** Their public profile photo (ADR-0024), or null. */
  photo: ProfilePhotoUrls | null;
  /** Their stars from reviews (ADR-0030): one decimal, or null without any. */
  ratingAverage: number | null;
  ratingCount: number;
}

/** The lender on an item's own page: also their bio (ADR-0025). */
export interface LenderDetail extends LenderSummary {
  bio: string | null;
}

/** The owner's view: everything, including the exact location. */
export interface OwnItem {
  id: string;
  status: ItemStatus;
  title: string;
  description: string;
  category: ItemCategory;
  pricing: ItemPricing;
  depositCents: number;
  /** Shortest and longest booking, in hours; null = no limit beyond the platform's (ADR-0015). */
  minRentalHours: number | null;
  maxRentalHours: number | null;
  /** Exact point, or null until set. Only ever sent to the owner. */
  location: GeoPoint | null;
  /** What everyone else sees (ADR-0007), or null until a location is set. */
  approximateLocation: GeoPoint | null;
  photos: PhotoView[];
  /** ISO-8601. */
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

/** Distance from the searcher to an item's fuzzed point, as a band (ADR-0007). */
export const DISTANCE_BANDS = [
  'UNDER_1_KM',
  '1_2_KM',
  '2_5_KM',
  '5_10_KM',
  'OVER_10_KM',
] as const;
export type DistanceBand = (typeof DISTANCE_BANDS)[number];

/** A search result. */
export interface PublicItemSummary {
  id: string;
  title: string;
  /**
   * The description's start: at most `DESCRIPTION_EXCERPT_MAX_LENGTH`
   * characters, cut at a word and ending in "…" when shortened.
   */
  descriptionExcerpt: string;
  category: ItemCategory;
  pricing: ItemPricing;
  depositCents: number;
  coverPhoto: PhotoUrls | null;
  lender: LenderSummary;
  approximateLocation: GeoPoint;
  distanceBand: DistanceBand;
}

/** The public item page. */
export interface PublicItemDetail {
  id: string;
  title: string;
  description: string;
  category: ItemCategory;
  pricing: ItemPricing;
  depositCents: number;
  minRentalHours: number | null;
  maxRentalHours: number | null;
  /** `READY` photos in display order. */
  photos: PublicPhoto[];
  lender: LenderDetail;
  approximateLocation: GeoPoint;
  publishedAt: string;
}

// --- Search -----------------------------------------------------------------------

export interface SearchItemsRequest {
  /** The searcher's chosen point; used for this query only, never stored or logged. */
  near: GeoPoint;
  radiusKm: SearchRadiusKm;
  /**
   * "Further away" (ADR-0023): only items farther than `radiusKm`, with no
   * upper limit, nearest first. The other filters still apply.
   */
  beyond?: boolean;
  /** Free text, matched in Greek and English. */
  q?: string;
  category?: ItemCategory;
  freeOnly?: boolean;
  /**
   * With `priceUnit`: items offering that unit at or below this rate, and
   * free items (ADR-0012).
   */
  maxPriceCents?: number;
  priceUnit?: PriceUnit;
  /** Opaque, from the previous page's `nextCursor`. */
  cursor?: string;
  limit?: number;
}

/** Nearest first (by the public point), ties broken by id. */
export interface SearchItemsResponse {
  items: PublicItemSummary[];
  /** Null on the last page. */
  nextCursor: string | null;
}

/** Allowed search radii (ADR-0007): fixed steps, so the radius can't be used to probe. */
export const SEARCH_RADIUS_KM = [1, 2, 5, 10, 25, 50] as const;
export type SearchRadiusKm = (typeof SEARCH_RADIUS_KM)[number];

// --- Search as you type -------------------------------------------------------------

/** A few nearby items whose words start with what has been typed so far. */
export interface SuggestItemsRequest {
  /** The searcher's chosen point; used for this query only, never stored or logged. */
  near: GeoPoint;
  radiusKm: SearchRadiusKm;
  /** What has been typed: `SUGGEST_MIN_LENGTH` to `SEARCH_QUERY_MAX_LENGTH` characters. */
  q: string;
}

export interface ItemSuggestion {
  id: string;
  title: string;
  /** The cover photo's smallest size, or null. */
  thumbnailUrl: string | null;
  distanceBand: DistanceBand;
}

/** Nearest first; at most `SUGGEST_LIMIT`. */
export interface SuggestItemsResponse {
  suggestions: ItemSuggestion[];
}

// --- Similar items ------------------------------------------------------------------

/**
 * Other lenders' items like this one, for its public page: same category,
 * near the item, most shared title words first, then nearest. At most
 * `SIMILAR_ITEMS_MAX`; each `distanceBand` is measured from this item.
 */
export interface SimilarItemsResponse {
  items: PublicItemSummary[];
}

// --- Category counts ---------------------------------------------------------------

/**
 * How many results each category would give: the search's area and filters,
 * apart from the category itself.
 */
export type CategoryCountsRequest = Omit<
  SearchItemsRequest,
  'category' | 'cursor' | 'limit'
>;

export interface CategoryCount {
  category: ItemCategory;
  count: number;
}

/** Only categories with at least one result. */
export interface CategoryCountsResponse {
  counts: CategoryCount[];
}

// --- Featured items -----------------------------------------------------------------

/** A strip of items to discover near the searcher, whatever the filters. */
export interface FeaturedItemsRequest {
  /** The searcher's chosen point; used for this query only, never stored or logged. */
  near: GeoPoint;
  radiusKm: SearchRadiusKm;
}

/**
 * At most `FEATURED_ITEMS_MAX` visible items within the radius: the most
 * often booked in the last 90 days first, then the most recently published.
 */
export interface FeaturedItemsResponse {
  items: PublicItemSummary[];
}
