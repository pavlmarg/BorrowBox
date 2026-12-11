import type { EntityManager } from 'typeorm';
import type {
  GeoPoint,
  ItemCategory,
  PriceUnit,
  ProfilePhotoUrls,
} from '@borrowbox/contracts';
import type { ItemRow } from '../items/items.repository';
import { LENDER_SHOWN } from '../lenders/lenders.repository';
import type { SearchCursor } from './search-paging';

/**
 * Public reads (ADR-0007). Every query here:
 * - sees only ACTIVE items whose lender is known and not deleted;
 * - filters, sorts and measures on `location_public` only, and never
 *   selects `location` or the offset;
 * - is fixed SQL: optional filters are `($n IS NULL OR …)`.
 */

/** A public item with its lender and cover, as the queries return it. */
export type PublicItemRow = Pick<
  ItemRow,
  | 'id'
  | 'title'
  | 'description'
  | 'category'
  | 'free'
  | 'hourly_cents'
  | 'daily_cents'
  | 'weekly_cents'
  | 'monthly_cents'
  | 'deposit_cents'
  | 'min_rental_hours'
  | 'max_rental_hours'
  | 'public_lat'
  | 'public_lng'
  | 'published_at'
> & {
  lender_id: string;
  lender_name: string;
  lender_photo: ProfilePhotoUrls | null;
  lender_bio: string | null;
  lender_rating_count: number;
  lender_rating_total: number;
  /** The first READY photo's key, if any. */
  cover_key: string | null;
  /** Metres from the reference point to the public point. */
  distance_m: number;
};

export interface SearchFilters {
  near: GeoPoint;
  radiusM: number;
  /** Only items farther than `radiusM`, with no upper limit (ADR-0023). */
  beyond: boolean;
  /** Trimmed; null for none. */
  text: string | null;
  category: ItemCategory | null;
  freeOnly: boolean;
  maxPriceCents: number | null;
  priceUnit: PriceUnit | null;
  after: SearchCursor | null;
  limit: number;
}

// The public columns, the lender and the cover. Fixed SQL, joined with +.
const PUBLIC_COLUMNS =
  'i.id, i.title, i.description, i.category, i.free,' +
  ' i.hourly_cents, i.daily_cents, i.weekly_cents, i.monthly_cents,' +
  ' i.deposit_cents, i.min_rental_hours, i.max_rental_hours, i.published_at,' +
  ' ST_Y(i.location_public::geometry) AS public_lat,' +
  ' ST_X(i.location_public::geometry) AS public_lng,' +
  ' l.user_id AS lender_id, l.display_name AS lender_name,' +
  ' l.photo AS lender_photo, l.bio AS lender_bio,' +
  ' l.rating_count AS lender_rating_count, l.rating_total AS lender_rating_total,' +
  ' (SELECT ph.public_key FROM item_photos ph' +
  "   WHERE ph.item_id = i.id AND ph.status = 'READY'" +
  '   ORDER BY ph.position LIMIT 1) AS cover_key';

const VISIBLE =
  ' FROM items i' +
  ' JOIN lenders l ON l.user_id = i.lender_id AND ' +
  LENDER_SHOWN;

/**
 * The search's filters on $1–$8: point (lng, lat), radius, text, category,
 * free only, maximum price and its unit. Shared by the search and the
 * category counts, so the counts always match what a search finds.
 * Text without a single searchable word ("!!!", "-") gives an empty query,
 * which would match nothing: it filters nothing instead, like blank text.
 */
const SEARCH_POINT =
  ' CROSS JOIN (SELECT ST_SetSRID(ST_MakePoint($1::float8, $2::float8), 4326)::geography AS pt) p' +
  " CROSS JOIN (SELECT websearch_to_tsquery('greek', $4::text)" +
  "                 || websearch_to_tsquery('english', $4::text) AS query) t" +
  " WHERE i.status = 'ACTIVE'";
/** Within the radius (GiST index), or beyond it ("Further away", ADR-0023). */
const WITHIN_RADIUS = ' AND ST_DWithin(i.location_public, p.pt, $3::float8)';
const BEYOND_RADIUS =
  ' AND NOT ST_DWithin(i.location_public, p.pt, $3::float8)';
const SEARCH_FILTERS = `
      AND ($4::text IS NULL
           OR numnode(t.query) = 0
           OR i.search_vector @@ t.query)
      AND ($5::text IS NULL OR i.category = $5::text)
      AND (NOT $6::boolean OR i.free)
      AND ($7::int IS NULL OR i.free OR
           CASE $8::text WHEN 'HOUR' THEN i.hourly_cents
                         WHEN 'DAY' THEN i.daily_cents
                         WHEN 'WEEK' THEN i.weekly_cents
                         WHEN 'MONTH' THEN i.monthly_cents
           END <= $7::int)`;
const SEARCH_MATCH = SEARCH_POINT + WITHIN_RADIUS + SEARCH_FILTERS;
const SEARCH_MATCH_BEYOND = SEARCH_POINT + BEYOND_RADIUS + SEARCH_FILTERS;

function matchParams(
  f: Omit<SearchFilters, 'beyond' | 'after' | 'limit'>,
): unknown[] {
  return [
    f.near.lng,
    f.near.lat,
    f.radiusM,
    f.text,
    f.category,
    f.freeOnly,
    f.maxPriceCents,
    f.priceUnit,
  ];
}

/** Nearest first, then id; `limit` rows after the cursor. */
export async function searchItems(
  tx: EntityManager,
  f: SearchFilters,
): Promise<PublicItemRow[]> {
  return tx.query(
    'SELECT ' +
      PUBLIC_COLUMNS +
      ', ST_Distance(i.location_public, p.pt) AS distance_m' +
      VISIBLE +
      (f.beyond ? SEARCH_MATCH_BEYOND : SEARCH_MATCH) +
      ` AND ($9::float8 IS NULL
               OR ST_Distance(i.location_public, p.pt) > $9::float8
               OR (ST_Distance(i.location_public, p.pt) = $9::float8 AND i.id > $10::uuid))
        ORDER BY distance_m, i.id
        LIMIT $11::int`,
    [
      ...matchParams(f),
      f.after?.distanceM ?? null,
      f.after?.itemId ?? null,
      f.limit,
    ],
  );
}

/** Results per category for the search's filters, without its category. */
export async function countByCategory(
  tx: EntityManager,
  f: Omit<SearchFilters, 'category' | 'beyond' | 'after' | 'limit'>,
): Promise<Array<{ category: ItemCategory; count: number }>> {
  const rows: Array<{ category: ItemCategory; count: string }> = await tx.query(
    'SELECT i.category, count(*) AS count' +
      VISIBLE +
      SEARCH_MATCH +
      ' GROUP BY i.category',
    matchParams({ ...f, category: null }),
  );
  return rows.map((r) => ({ category: r.category, count: Number(r.count) }));
}

/**
 * Search as you type: the nearest visible items in which every word matches
 * as a prefix of a stored word ("δραπ" → "Δράπανο"), or its Greek or
 * English stem does ("σκάλες" → "Σκάλα", "μπαταρια" → "μπαταρίας",
 * "drills" → "drill"). `words` must contain only letters and digits, so
 * `to_tsquery` can't meet any syntax.
 */
export async function suggestItems(
  tx: EntityManager,
  near: GeoPoint,
  radiusM: number,
  words: string[],
  limit: number,
): Promise<PublicItemRow[]> {
  return tx.query(
    'SELECT ' +
      PUBLIC_COLUMNS +
      ', ST_Distance(i.location_public, p.pt) AS distance_m' +
      VISIBLE +
      ' CROSS JOIN (SELECT ST_SetSRID(ST_MakePoint($1::float8, $2::float8), 4326)::geography AS pt) p' +
      ` WHERE i.status = 'ACTIVE'
          AND ST_DWithin(i.location_public, p.pt, $3::float8)
          AND NOT EXISTS (
            SELECT 1 FROM unnest($4::text[]) AS w(word)
             WHERE NOT (i.search_vector @@ (to_tsquery('simple', w.word || ':*')
                                         || to_tsquery('greek', w.word || ':*')
                                         || to_tsquery('english', w.word || ':*'))))
        ORDER BY distance_m, i.id
        LIMIT $5::int`,
    [near.lng, near.lat, radiusM, words, limit],
  );
}

/** How far back bookings count for featured items. */
export const FEATURED_BOOKINGS_DAYS = 90;

/**
 * Featured items on Explore: the visible items within `radiusM` of `near`
 * booked most often in the last 90 days, then the most recently published
 * (so the newest items fill in where nothing is booked yet).
 * `distance_m` is measured from `near`.
 */
export async function featuredItems(
  tx: EntityManager,
  near: GeoPoint,
  radiusM: number,
  limit: number,
): Promise<PublicItemRow[]> {
  return tx.query(
    'SELECT ' +
      PUBLIC_COLUMNS +
      ', ST_Distance(i.location_public, p.pt) AS distance_m' +
      VISIBLE +
      ' CROSS JOIN (SELECT ST_SetSRID(ST_MakePoint($1::float8, $2::float8), 4326)::geography AS pt) p' +
      ` CROSS JOIN LATERAL (
          SELECT count(*) AS n FROM item_bookings ib
           WHERE ib.item_id = i.id
             AND ib.booked_at > now() - make_interval(days => $5::int)) b
        WHERE i.status = 'ACTIVE'
          AND ST_DWithin(i.location_public, p.pt, $3::float8)
        ORDER BY b.n DESC, i.published_at DESC, i.id
        LIMIT $4::int`,
    [near.lng, near.lat, radiusM, limit, FEATURED_BOOKINGS_DAYS],
  );
}

/** From `booking.accepted` / `.confirmed`: one row per booking, so repeats count once. */
export async function saveItemBooking(
  tx: EntityManager,
  bookingId: string,
  itemId: string,
  bookedAt: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO item_bookings (booking_id, item_id, booked_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (booking_id) DO NOTHING`,
    [bookingId, itemId, bookedAt],
  );
}

/** Deletes bookings older than the featured window; returns how many. */
export async function pruneItemBookings(tx: EntityManager): Promise<number> {
  // TypeORM returns [rows, rowCount] for DELETE.
  const [, deleted]: [unknown[], number] = await tx.query(
    `DELETE FROM item_bookings
      WHERE booked_at <= now() - make_interval(days => $1::int)`,
    [FEATURED_BOOKINGS_DAYS],
  );
  return deleted;
}

/**
 * Other lenders' visible items like `itemId` (S1–S4): same category, public
 * point within `radiusM` of its public point, most shared title words first
 * (titles are the search vector's weight-A words), then nearest, then id.
 * `distance_m` is measured from the item. Empty if the item isn't visible.
 */
export async function similarItems(
  tx: EntityManager,
  itemId: string,
  radiusM: number,
  limit: number,
): Promise<Array<PublicItemRow & { shared_words: number }>> {
  return tx.query(
    `WITH base AS (
       SELECT i.id, i.lender_id, i.category, i.location_public,
              tsvector_to_array(ts_filter(i.search_vector, '{a}')) AS words
         FROM items i
         JOIN lenders l ON l.user_id = i.lender_id AND ` +
      LENDER_SHOWN +
      `
        WHERE i.id = $1 AND i.status = 'ACTIVE')
     SELECT ` +
      PUBLIC_COLUMNS +
      ', ST_Distance(i.location_public, b.location_public) AS distance_m,' +
      ' cardinality(ARRAY(' +
      "   SELECT unnest(tsvector_to_array(ts_filter(i.search_vector, '{a}')))" +
      '   INTERSECT SELECT unnest(b.words))) AS shared_words' +
      VISIBLE +
      ` CROSS JOIN base b
       WHERE i.status = 'ACTIVE'
         AND i.id <> b.id
         AND i.lender_id <> b.lender_id
         AND i.category = b.category
         AND ST_DWithin(i.location_public, b.location_public, $2::float8)
       ORDER BY shared_words DESC, distance_m, i.id
       LIMIT $3::int`,
    [itemId, radiusM, limit],
  );
}

/** The public item, or null if it isn't publicly visible. */
export async function findPublicItem(
  tx: EntityManager,
  itemId: string,
): Promise<Omit<PublicItemRow, 'distance_m'> | null> {
  const [row] = await tx.query(
    'SELECT ' +
      PUBLIC_COLUMNS +
      VISIBLE +
      " WHERE i.id = $1 AND i.status = 'ACTIVE'",
    [itemId],
  );
  return row ?? null;
}

/**
 * The lender's visible items, newest first (ADR-0025). Empty for unknown
 * and deleted lenders. No distance: `distance_m` is 0.
 */
export async function lenderItems(
  tx: EntityManager,
  lenderId: string,
  limit: number,
): Promise<PublicItemRow[]> {
  return tx.query(
    'SELECT ' +
      PUBLIC_COLUMNS +
      ', 0 AS distance_m' +
      VISIBLE +
      ` WHERE i.lender_id = $1 AND i.status = 'ACTIVE'
        ORDER BY i.published_at DESC, i.id
        LIMIT $2::int`,
    [lenderId, limit],
  );
}

export interface PersonRow {
  user_id: string;
  display_name: string;
  photo: ProfilePhotoUrls | null;
  item_count: number;
}

/**
 * Name search (ADR-0025): known, live lenders with at least one ACTIVE item
 * in which every word of `words` starts a word of the name. Names are
 * lower-cased and Greek-folded with `foldFrom`/`foldTo` (see name-words.ts),
 * like `words`. Most items first, then by name and id.
 */
export async function suggestPeople(
  tx: EntityManager,
  words: string[],
  foldFrom: string,
  foldTo: string,
  limit: number,
): Promise<PersonRow[]> {
  return tx.query(
    `SELECT l.user_id, l.display_name, l.photo, count(*)::int AS item_count
       FROM lenders l
       JOIN items i ON i.lender_id = l.user_id AND i.status = 'ACTIVE'
      WHERE ` +
      LENDER_SHOWN +
      `
        AND NOT EXISTS (
          SELECT 1 FROM unnest($1::text[]) AS w(word)
           WHERE NOT EXISTS (
             SELECT 1
               FROM regexp_split_to_table(
                      translate(lower(l.display_name), $2::text, $3::text),
                      '[^[:alnum:]]+') AS n(part)
              WHERE starts_with(n.part, w.word)))
      GROUP BY l.user_id
      ORDER BY item_count DESC, l.display_name, l.user_id
      LIMIT $4::int`,
    [words, foldFrom, foldTo, limit],
  );
}

/** READY photos of a public item, in display order. */
export async function listPublicPhotos(
  tx: EntityManager,
  itemId: string,
): Promise<Array<{ id: string; public_key: string }>> {
  return tx.query(
    `SELECT id, public_key FROM item_photos
      WHERE item_id = $1 AND status = 'READY'
      ORDER BY position`,
    [itemId],
  );
}
