import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import type { AuthUser } from '@borrowbox/auth';
import {
  adminNote,
  createEnvelope,
  hasContactDetails,
  ITEM_REPORT_DETAILS_MAX_LENGTH,
  ItemRemovedV1,
  ItemUpdatedV1,
  type AdminItemReport,
  type AdminRemovedItemsResponse,
  type ReportAction,
} from '@borrowbox/contracts';
import { addToOutbox } from '@borrowbox/outbox';
import { DATA_SOURCE } from '@borrowbox/service-kit';
import type { CatalogConfig } from '../config';
import {
  findItemOwner,
  findOwnItem,
  photoUrls,
  toSnapshot,
  type ItemRow,
} from '../items/items.repository';
import { isLenderBlocked } from '../lenders/lenders.repository';
import { CatalogError } from '../rpc/rpc-errors';
import type { ReportItemDto } from './reports.dto';
import {
  insertItemReport,
  lockItemForAdmin,
  recordAdminAction,
  removedItems,
  reportedItems,
  resolveItemReports,
  setRemoved,
} from './reports.repository';

const NOT_FOUND = () => new CatalogError('NOT_FOUND', 'Item not found');
const invalid = (field: string) =>
  new CatalogError('VALIDATION_FAILED', `Invalid fields: ${field}`);
const invalidState = (message: string) =>
  new CatalogError('INVALID_STATE', message);

/**
 * Reported listings (ADR-0031, A6/A9): people report what they see; an
 * admin dismisses the reports or removes the listing (`REMOVED`: hidden,
 * frozen, its bookings cancelled by Bookings from `item.removed`), and may
 * restore it to `PAUSED`. Every decision is written to `admin_actions`
 * with its note, in the transaction of the change.
 */
@Injectable()
export class ReportsService {
  private readonly photosBaseUrl: string;

  constructor(
    @Inject(DATA_SOURCE) private readonly dataSource: DataSource,
    config: ConfigService<CatalogConfig, true>,
  ) {
    this.photosBaseUrl = config.get('PHOTOS_BASE_URL', { infer: true });
  }

  /** Someone else's live listing, once per person; repeats change nothing. */
  async report(user: AuthUser, dto: ReportItemDto): Promise<void> {
    const details = dto.details?.trim() || null;
    if (
      details &&
      (details.length > ITEM_REPORT_DETAILS_MAX_LENGTH ||
        hasContactDetails(details))
    ) {
      throw invalid('details');
    }
    await this.dataSource.transaction(async (tx) => {
      if (await isLenderBlocked(tx, user.userId)) {
        throw new CatalogError('UNAUTHENTICATED', 'Authentication required');
      }
      const item = await findItemOwner(tx, dto.itemId);
      if (!item || (item.status !== 'ACTIVE' && item.status !== 'PAUSED')) {
        throw NOT_FOUND();
      }
      if (item.lender_id === user.userId) {
        throw new CatalogError('OWN_ITEM', 'You can’t report your own item');
      }
      await insertItemReport(tx, {
        itemId: dto.itemId,
        reporterId: user.userId,
        reason: dto.reason,
        details,
      });
    });
  }

  async reported(): Promise<AdminItemReport[]> {
    const rows = await reportedItems(this.dataSource.manager);
    return rows.map((row) => ({
      item: {
        id: row.id,
        title: row.title,
        description: row.description,
        status: row.status,
        lenderId: row.lender_id,
        lenderName: row.lender_name,
        coverPhoto: row.cover_key
          ? photoUrls(this.photosBaseUrl, row.cover_key)
          : null,
      },
      reports: row.reports.map((r) => ({
        reporterId: r.reporterId,
        reason: r.reason,
        details: r.details,
        at: new Date(r.at).toISOString(),
      })),
    }));
  }

  /** Dismisses the reports, or removes the listing (its lender told why). */
  async decide(
    admin: AuthUser,
    itemId: string,
    action: ReportAction,
    rawNote: string,
    correlationId: string,
  ): Promise<void> {
    const note = adminNote(rawNote);
    if (!note) throw invalid('note');
    await this.dataSource.transaction(async (tx) => {
      const item = await lockItemForAdmin(tx, itemId);
      if (!item) throw NOT_FOUND();
      const open = await resolveItemReports(tx, item.id, action);
      if (open === 0) throw invalidState('This listing has no open reports');
      if (
        action === 'REMOVE' &&
        item.status !== 'DELETED' &&
        item.status !== 'REMOVED'
      ) {
        await setRemoved(tx, item.id, true);
        const after = (await findOwnItem(
          tx,
          item.id,
          item.lender_id,
        )) as ItemRow;
        await addToOutbox(
          tx,
          createEnvelope(ItemUpdatedV1, toSnapshot(after), { correlationId }),
        );
        await addToOutbox(
          tx,
          createEnvelope(
            ItemRemovedV1,
            {
              itemId: item.id,
              lenderId: item.lender_id,
              title: after.title,
              note,
            },
            { correlationId },
          ),
        );
      }
      await recordAdminAction(tx, {
        adminId: admin.userId,
        action: `ITEM_${action}`,
        targetId: item.id,
        note,
      });
    });
  }

  async removed(): Promise<AdminRemovedItemsResponse> {
    const rows = await removedItems(this.dataSource.manager);
    return {
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        lenderId: r.lender_id,
        removedAt: r.removed_at.toISOString(),
      })),
    };
  }

  /** A removal that was a mistake: back to PAUSED, for its lender to decide. */
  async restore(
    admin: AuthUser,
    itemId: string,
    rawNote: string,
    correlationId: string,
  ): Promise<void> {
    const note = adminNote(rawNote);
    if (!note) throw invalid('note');
    await this.dataSource.transaction(async (tx) => {
      const item = await lockItemForAdmin(tx, itemId);
      if (!item) throw NOT_FOUND();
      if (item.status !== 'REMOVED') {
        throw invalidState('Only a removed listing can be restored');
      }
      await setRemoved(tx, item.id, false);
      const after = (await findOwnItem(tx, item.id, item.lender_id)) as ItemRow;
      await addToOutbox(
        tx,
        createEnvelope(ItemUpdatedV1, toSnapshot(after), { correlationId }),
      );
      await recordAdminAction(tx, {
        adminId: admin.userId,
        action: 'ITEM_RESTORED',
        targetId: item.id,
        note,
      });
    });
  }
}
