import { randomUUID } from 'node:crypto';
import {
  CatalogRpc,
  createEnvelope,
  ReviewCreatedV1,
  ReviewRemovedV1,
  UserRegisteredV1,
  UserSuspendedV1,
  UserUnsuspendedV1,
  type AdminItemReportsResponse,
  type AdminRemovedItemsResponse,
  type CatalogDataExport,
  type CatalogRpcPattern,
  type GeoPoint,
  type OwnItem,
  type PublicItemDetail,
  type RpcErrorBody,
  type SearchItemsResponse,
} from '@borrowbox/contracts';
import {
  startPostgres,
  startRabbitMq,
  startRedis,
  type TestPostgres,
  type TestRabbitMq,
  type TestRedis,
} from '@borrowbox/testing';
import {
  startCatalog,
  type CatalogHarness,
} from '../../testing/catalog-harness';
import { ReviewEventsConsumer } from '../lenders/review-events.consumer';
import { UserEventsConsumer } from '../lenders/user-events.consumer';

const ATHENS: GeoPoint = { lat: 37.9838, lng: 23.7275 };

/**
 * Phase 6 in Catalog, over real TCP with Postgres + PostGIS: reporting a
 * listing, an admin removing and restoring it (ADR-0031), suspended
 * lenders' items leaving search, and the stars on lender cards (ADR-0030).
 */
describe('Reports, removal, suspensions and stars (integration)', () => {
  let pg: TestPostgres;
  let rabbit: TestRabbitMq;
  let redis: TestRedis;
  let catalog: CatalogHarness;
  const savedEnv = { ...process.env };
  const admin = randomUUID();
  const NOTE = 'Weapons are prohibited on BorrowBox.';

  beforeAll(async () => {
    [pg, rabbit, redis] = await Promise.all([
      startPostgres(),
      startRabbitMq(),
      startRedis(),
    ]);
    catalog = await startCatalog({
      databaseUrl: pg.urlFor('catalog'),
      rabbitmqUrl: rabbit.url,
      redisUrl: redis.url,
    });
  });

  afterAll(async () => {
    await catalog?.close();
    process.env = savedEnv;
    await Promise.all([pg?.stop(), rabbit?.stop(), redis?.stop()]);
  });

  async function as<P extends CatalogRpcPattern>(
    userId: string,
    pattern: P,
    data: unknown,
  ) {
    return catalog.send(pattern, data, {
      accessToken: await catalog.tokenFor(userId),
    });
  }

  async function asAdmin<P extends CatalogRpcPattern>(
    pattern: P,
    data: unknown,
  ) {
    return catalog.send(pattern, data, {
      accessToken: await catalog.adminTokenFor(admin),
    });
  }

  async function failure(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (err) {
      return (err as RpcErrorBody).code;
    }
    throw new Error('expected the call to fail');
  }

  const users = () => catalog.app.get(UserEventsConsumer);

  /** A known, verified lender with one published item. */
  async function listed(): Promise<{ lender: string; item: OwnItem }> {
    const lender = randomUUID();
    const registered = createEnvelope(UserRegisteredV1, {
      userId: lender,
      email: 'private@example.com',
      displayName: 'Lena',
      locale: 'el',
    });
    await users().handle(registered, UserRegisteredV1.routingKey);
    await catalog.dataSource.query(
      `INSERT INTO verified_lenders (user_id, verified_at) VALUES ($1, now())`,
      [lender],
    );
    const item: OwnItem = await as(lender, CatalogRpc.create, {
      itemId: randomUUID(),
      title: 'Hunting crossbow',
      description: 'Barely used',
      category: 'sports',
      pricing: { free: false, dailyCents: 500 },
      depositCents: 2000,
    });
    await as(lender, CatalogRpc.setLocation, {
      itemId: item.id,
      location: ATHENS,
    });
    await catalog.dataSource.query(
      `INSERT INTO item_photos (item_id, status, position, upload_key,
                                content_type, size_bytes, public_key)
       VALUES ($1, 'READY', 0, $2, 'image/jpeg', 1000, $3)`,
      [item.id, `incoming/${randomUUID()}`, randomUUID()],
    );
    await as(lender, CatalogRpc.publish, { itemId: item.id });
    return { lender, item };
  }

  async function found(itemId: string): Promise<boolean> {
    const { items }: SearchItemsResponse = await catalog.send(
      CatalogRpc.search,
      { near: ATHENS, radiusKm: 5 },
    );
    return items.some((i) => i.id === itemId);
  }

  async function routingKeys(itemId: string): Promise<string[]> {
    const rows: Array<{ routing_key: string }> = await catalog.dataSource.query(
      `SELECT routing_key FROM outbox
          WHERE envelope->'payload'->>'itemId' = $1 ORDER BY id`,
      [itemId],
    );
    return rows.map((r) => r.routing_key);
  }

  it('removes a reported listing, freezes it, and restores it to paused', async () => {
    const { lender, item } = await listed();
    const reporter = randomUUID();
    expect(
      await failure(
        as(lender, CatalogRpc.report, { itemId: item.id, reason: 'OTHER' }),
      ),
    ).toBe('OWN_ITEM');
    expect(
      await failure(
        as(reporter, CatalogRpc.report, {
          itemId: item.id,
          reason: 'SCAM',
          details: 'Call 6912345678 instead',
        }),
      ),
    ).toBe('VALIDATION_FAILED');
    await as(reporter, CatalogRpc.report, {
      itemId: item.id,
      reason: 'PROHIBITED',
      details: 'A weapon',
    });
    await as(reporter, CatalogRpc.report, {
      itemId: item.id,
      reason: 'OTHER',
    }); // the first report stays

    const { reports }: AdminItemReportsResponse = await asAdmin(
      CatalogRpc.adminItemReports,
      {},
    );
    const mine = reports.find((r) => r.item.id === item.id);
    expect(mine?.reports).toEqual([
      expect.objectContaining({ reason: 'PROHIBITED', details: 'A weapon' }),
    ]);
    expect(mine?.item).toMatchObject({ lenderName: 'Lena', status: 'ACTIVE' });
    expect(await failure(as(lender, CatalogRpc.adminItemReports, {}))).toBe(
      'FORBIDDEN',
    );

    await asAdmin(CatalogRpc.adminDecideItemReport, {
      itemId: item.id,
      action: 'REMOVE',
      note: NOTE,
    });
    expect(await found(item.id)).toBe(false);
    expect(
      await failure(catalog.send(CatalogRpc.getPublic, { itemId: item.id })),
    ).toBe('NOT_FOUND');
    expect((await routingKeys(item.id)).slice(-2)).toEqual([
      'item.updated.v1',
      'item.removed.v1',
    ]);
    // Frozen for its lender, who may still delete it.
    const own: OwnItem = await as(lender, CatalogRpc.getOwn, {
      itemId: item.id,
    });
    expect(own.status).toBe('REMOVED');
    expect(
      await failure(as(lender, CatalogRpc.unpause, { itemId: item.id })),
    ).toBe('INVALID_STATE');
    expect(
      await failure(
        as(lender, CatalogRpc.update, { itemId: item.id, title: 'Crossbow' }),
      ),
    ).toBe('INVALID_STATE');
    // No more open reports: a second decision is refused.
    expect(
      await failure(
        asAdmin(CatalogRpc.adminDecideItemReport, {
          itemId: item.id,
          action: 'DISMISS',
          note: NOTE,
        }),
      ),
    ).toBe('INVALID_STATE');

    const removed: AdminRemovedItemsResponse = await asAdmin(
      CatalogRpc.adminRemovedItems,
      {},
    );
    expect(removed.items.map((i) => i.id)).toContain(item.id);
    await asAdmin(CatalogRpc.adminRestoreItem, {
      itemId: item.id,
      note: 'Removed by mistake.',
    });
    expect(
      (await as(lender, CatalogRpc.getOwn, { itemId: item.id })).status,
    ).toBe('PAUSED');
    await as(lender, CatalogRpc.unpause, { itemId: item.id });
    expect(await found(item.id)).toBe(true);

    const audit: Array<{ action: string }> = await catalog.dataSource.query(
      `SELECT action FROM admin_actions WHERE target_id = $1 ORDER BY created_at`,
      [item.id],
    );
    expect(audit.map((a) => a.action)).toEqual([
      'ITEM_REMOVE',
      'ITEM_RESTORED',
    ]);

    const exported: CatalogDataExport = await as(
      reporter,
      CatalogRpc.exportMe,
      {},
    );
    expect(exported.itemReports).toEqual([
      expect.objectContaining({ itemId: item.id, reason: 'PROHIBITED' }),
    ]);
  });

  it('hides a suspended lender’s items and refuses their writes until lifted', async () => {
    const { lender, item } = await listed();
    const suspended = createEnvelope(UserSuspendedV1, {
      userId: lender,
      until: null,
    });
    await users().handle(suspended, UserSuspendedV1.routingKey);
    expect(await found(item.id)).toBe(false);
    expect(
      await failure(as(lender, CatalogRpc.pause, { itemId: item.id })),
    ).toBe('UNAUTHENTICATED');

    // An older event arriving late changes nothing.
    const stale = createEnvelope(UserUnsuspendedV1, { userId: lender });
    stale.occurredAt = new Date(Date.now() - 60_000).toISOString();
    await users().handle(stale, UserUnsuspendedV1.routingKey);
    expect(await found(item.id)).toBe(false);

    await users().handle(
      createEnvelope(UserUnsuspendedV1, { userId: lender }),
      UserUnsuspendedV1.routingKey,
    );
    expect(await found(item.id)).toBe(true);

    // A suspension that already ended hides nothing.
    await users().handle(
      createEnvelope(UserSuspendedV1, {
        userId: lender,
        until: new Date(Date.now() - 1000).toISOString(),
      }),
      UserSuspendedV1.routingKey,
    );
    expect(await found(item.id)).toBe(true);
  });

  it('shows the lender’s stars as Bookings last counted them', async () => {
    const { lender, item } = await listed();
    const reviews = catalog.app.get(ReviewEventsConsumer);
    const base = {
      reviewId: randomUUID(),
      bookingId: randomUUID(),
      itemTitle: item.title,
      authorId: randomUUID(),
      subjectId: lender,
      rating: 4,
    };
    const created = createEnvelope(ReviewCreatedV1, {
      ...base,
      subject: { count: 2, total: 9 },
    });
    await reviews.handle(created, ReviewCreatedV1.routingKey);
    await reviews.handle(created, ReviewCreatedV1.routingKey); // once only
    const older = createEnvelope(ReviewRemovedV1, {
      ...base,
      note: NOTE,
      subject: { count: 1, total: 5 },
    });
    older.occurredAt = new Date(Date.now() - 60_000).toISOString();
    await reviews.handle(older, ReviewRemovedV1.routingKey);

    const page: PublicItemDetail = await catalog.send(CatalogRpc.getPublic, {
      itemId: item.id,
    });
    expect(page.lender).toMatchObject({ ratingAverage: 4.5, ratingCount: 2 });
  });
});
