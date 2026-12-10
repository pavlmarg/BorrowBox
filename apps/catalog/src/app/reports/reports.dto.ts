import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import {
  ADMIN_NOTE_MAX_LENGTH,
  ITEM_REPORT_DETAILS_MAX_LENGTH,
  ITEM_REPORT_REASONS,
  REPORT_ACTIONS,
  type DecideItemReportRequest,
  type ItemReportReason,
  type ReportAction,
  type ReportItemRequest,
  type RestoreItemRequest,
} from '@borrowbox/contracts';

/** Shapes only; texts are trimmed and checked in the service. */
export class ReportItemDto implements ReportItemRequest {
  @IsUUID()
  itemId!: string;

  @IsIn(ITEM_REPORT_REASONS)
  reason!: ItemReportReason;

  @IsOptional()
  @IsString()
  @MaxLength(ITEM_REPORT_DETAILS_MAX_LENGTH + 100)
  details?: string;
}

export class DecideItemReportDto implements DecideItemReportRequest {
  @IsUUID()
  itemId!: string;

  @IsIn(REPORT_ACTIONS)
  action!: ReportAction;

  @IsString()
  @MaxLength(ADMIN_NOTE_MAX_LENGTH + 100)
  note!: string;
}

export class RestoreItemDto implements RestoreItemRequest {
  @IsUUID()
  itemId!: string;

  @IsString()
  @MaxLength(ADMIN_NOTE_MAX_LENGTH + 100)
  note!: string;
}
