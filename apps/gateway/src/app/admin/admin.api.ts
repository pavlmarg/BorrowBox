import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  ADMIN_CASE_KINDS,
  ADMIN_NOTE_MAX_LENGTH,
  ADMIN_NOTE_MIN_LENGTH,
  EMAIL_MAX_LENGTH,
  HANDOFF_ANSWERS,
  HANDOFF_DECISIONS,
  HANDOFF_PHASES,
  ITEM_REPORT_REASONS,
  ITEM_STATUSES,
  REPORT_ACTIONS,
  REPORT_REASONS,
  SUSPENSION_REASONS,
  USER_ROLES,
  type AdminCaseKind,
  type HandoffAnswer,
  type HandoffDecision,
  type HandoffPhase,
  type ItemReportReason,
  type ItemStatus,
  type ReportAction,
  type ReportReason,
  type SuspensionReason,
  type UserRole,
} from '@borrowbox/contracts';
import { SuspensionResponse } from '../api.dto';
import { BookingViewResponse, ReviewResponse } from '../bookings/bookings.api';
import { ClaimResponse } from '../bookings/claims.api';
import { ConditionPhotoResponse } from '../bookings/handoff.api';
import { PhotoUrlsResponse } from '../items/items.api';

// HTTP DTOs of the admin area (ADR-0031). Every change carries a note: the
// audit trail's reason and, where someone is affected, the statement of
// reasons they're emailed. The services check everything again.

class AdminNoteBody {
  @ApiProperty({
    minLength: ADMIN_NOTE_MIN_LENGTH,
    maxLength: ADMIN_NOTE_MAX_LENGTH,
    description:
      'Why: kept in the audit trail and, where someone is affected, emailed to them',
  })
  @IsString()
  @MinLength(ADMIN_NOTE_MIN_LENGTH)
  @MaxLength(ADMIN_NOTE_MAX_LENGTH + 100)
  note!: string;
}

export class AdminCasesQuery {
  @ApiProperty({ enum: ADMIN_CASE_KINDS, enumName: 'AdminCaseKind' })
  @IsIn(ADMIN_CASE_KINDS)
  kind!: AdminCaseKind;
}

export class DecideHandoffBody extends AdminNoteBody {
  @ApiProperty({
    enum: HANDOFF_DECISIONS,
    enumName: 'HandoffDecision',
    description:
      'PICKED_UP or NO_HANDOFF (expires, full refund) for a pickup; RETURNED for a return',
  })
  @IsIn(HANDOFF_DECISIONS)
  decision!: HandoffDecision;
}

export class DecideDisputeBody extends AdminNoteBody {
  @ApiProperty({
    minimum: 0,
    description: 'Cents of the deposit for the lender: 0 to the claimed amount',
  })
  @IsInt()
  @Min(0)
  awardCents!: number;
}

export class DecideReportBody extends AdminNoteBody {
  @ApiProperty({ enum: REPORT_ACTIONS, enumName: 'ReportAction' })
  @IsIn(REPORT_ACTIONS)
  action!: ReportAction;
}

export class AdminNoteOnlyBody extends AdminNoteBody {}

/** Exactly one of the two; the email travels in the body, never the URL. */
export class FindUserBody {
  @ApiPropertyOptional({ format: 'email' })
  @IsOptional()
  @IsEmail()
  @MaxLength(EMAIL_MAX_LENGTH)
  email?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class SuspendUserBody extends AdminNoteBody {
  @ApiProperty({ enum: SUSPENSION_REASONS, enumName: 'SuspensionReason' })
  @IsIn(SUSPENSION_REASONS)
  reason!: SuspensionReason;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'In the future; absent: until an admin lifts it',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  until?: string;
}

// --- Responses -----------------------------------------------------------------

export class AdminCountsResponse {
  @ApiProperty({ description: 'Handoffs nobody could confirm' })
  inReview!: number;
  @ApiProperty() disputes!: number;
  @ApiProperty({ description: 'Reported messages' }) messageReports!: number;
  @ApiProperty({ description: 'Reported reviews' }) reviewReports!: number;
  @ApiProperty({ description: 'Reported listings' }) itemReports!: number;
}

export class AdminBookingResponse extends OmitType(BookingViewResponse, [
  'role',
  'itemBookable',
] as const) {}

export class AdminCasesResponse {
  @ApiProperty({ type: [AdminBookingResponse], description: 'Oldest first' })
  cases!: AdminBookingResponse[];
}

export class AdminHandoffAnswersResponse {
  @ApiProperty({ enum: HANDOFF_PHASES, enumName: 'HandoffPhase' })
  phase!: HandoffPhase;
  @ApiProperty({
    enum: HANDOFF_ANSWERS,
    enumName: 'HandoffAnswer',
    nullable: true,
  })
  lender!: HandoffAnswer | null;
  @ApiProperty({
    enum: HANDOFF_ANSWERS,
    enumName: 'HandoffAnswer',
    nullable: true,
  })
  renter!: HandoffAnswer | null;
}

export class AdminHandoffRecordResponse {
  @ApiProperty({ enum: HANDOFF_PHASES, enumName: 'HandoffPhase' })
  phase!: HandoffPhase;
  @ApiProperty({
    description: 'QR, CODE, CONFIRMED (both answered), ADMIN or RETURN_SCAN',
  })
  method!: string;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class AdminCaseResponse {
  @ApiProperty({ type: AdminBookingResponse }) booking!: AdminBookingResponse;
  @ApiProperty({ type: [AdminHandoffAnswersResponse] })
  answers!: AdminHandoffAnswersResponse[];
  @ApiProperty({ type: [AdminHandoffRecordResponse] })
  handoffs!: AdminHandoffRecordResponse[];
  @ApiProperty({ type: ClaimResponse, nullable: true })
  claim!: ClaimResponse | null;
  @ApiProperty({
    type: [ConditionPhotoResponse],
    description: "Both people's condition photos (5-minute links)",
  })
  photos!: ConditionPhotoResponse[];
}

export class AdminReportResponse {
  @ApiProperty({ format: 'uuid' }) reporterId!: string;
  @ApiProperty({ enum: REPORT_REASONS, enumName: 'ReportReason' })
  reason!: ReportReason;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class AdminMessageReportResponse {
  @ApiProperty({ format: 'uuid' }) messageId!: string;
  @ApiProperty({ format: 'uuid' }) conversationId!: string;
  @ApiProperty({ format: 'uuid' }) itemId!: string;
  @ApiProperty() itemTitle!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  senderId!: string | null;
  @ApiProperty({ nullable: true, type: String }) senderName!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Unmasked (viewing is logged); null if erased or removed',
  })
  text!: string | null;
  @ApiProperty({ format: 'date-time' }) sentAt!: string;
  @ApiProperty({ type: [AdminReportResponse] })
  reports!: AdminReportResponse[];
}

export class AdminMessageReportsResponse {
  @ApiProperty({ type: [AdminMessageReportResponse] })
  reports!: AdminMessageReportResponse[];
}

export class AdminReviewReportResponse {
  @ApiProperty({ type: ReviewResponse }) review!: ReviewResponse;
  @ApiProperty({ format: 'uuid', description: 'Whom the review is about' })
  subjectId!: string;
  @ApiProperty({ type: [AdminReportResponse] })
  reports!: AdminReportResponse[];
}

export class AdminReviewReportsResponse {
  @ApiProperty({ type: [AdminReviewReportResponse] })
  reports!: AdminReviewReportResponse[];
}

export class AdminReportedItemResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ enum: ITEM_STATUSES, enumName: 'ItemStatus' })
  status!: ItemStatus;
  @ApiProperty({ format: 'uuid' }) lenderId!: string;
  @ApiProperty({ nullable: true, type: String }) lenderName!: string | null;
  @ApiProperty({ type: PhotoUrlsResponse, nullable: true })
  coverPhoto!: PhotoUrlsResponse | null;
}

export class AdminItemReportEntryResponse {
  @ApiProperty({ format: 'uuid' }) reporterId!: string;
  @ApiProperty({ enum: ITEM_REPORT_REASONS, enumName: 'ItemReportReason' })
  reason!: ItemReportReason;
  @ApiProperty({ nullable: true, type: String }) details!: string | null;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class AdminItemReportResponse {
  @ApiProperty({ type: AdminReportedItemResponse })
  item!: AdminReportedItemResponse;
  @ApiProperty({ type: [AdminItemReportEntryResponse] })
  reports!: AdminItemReportEntryResponse[];
}

export class AdminItemReportsResponse {
  @ApiProperty({ type: [AdminItemReportResponse] })
  reports!: AdminItemReportResponse[];
}

export class AdminRemovedItemResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ format: 'uuid' }) lenderId!: string;
  @ApiProperty({ format: 'date-time' }) removedAt!: string;
}

export class AdminRemovedItemsResponse {
  @ApiProperty({
    type: [AdminRemovedItemResponse],
    description: 'Newest first',
  })
  items!: AdminRemovedItemResponse[];
}

export class AdminAccountResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Null once erased',
  })
  email!: string | null;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ enum: USER_ROLES, enumName: 'UserRole' }) role!: UserRole;
  @ApiProperty() emailVerified!: boolean;
  @ApiProperty() idVerified!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty() deleted!: boolean;
  @ApiProperty({
    type: SuspensionResponse,
    nullable: true,
    description: 'The suspension in force',
  })
  suspension!: SuspensionResponse | null;
}

export class AdminUserResponse {
  @ApiProperty({ type: AdminAccountResponse }) account!: AdminAccountResponse;
  @ApiProperty({
    type: [AdminBookingResponse],
    description: 'Their most recent bookings on either side, newest first',
  })
  bookings!: AdminBookingResponse[];
  @ApiProperty() messageReportsAgainst!: number;
  @ApiProperty() reviewReportsAgainst!: number;
}
