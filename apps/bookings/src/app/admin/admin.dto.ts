import { IsIn, IsInt, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import {
  ADMIN_CASE_KINDS,
  ADMIN_NOTE_MAX_LENGTH,
  HANDOFF_DECISIONS,
  REPORT_ACTIONS,
  type AdminCaseKind,
  type AdminCaseRequest,
  type AdminCasesRequest,
  type AdminUserRequest,
  type DecideDisputeRequest,
  type DecideHandoffRequest,
  type DecideMessageReportRequest,
  type DecideReviewReportRequest,
  type HandoffDecision,
  type ReportAction,
} from '@borrowbox/contracts';

/** Shapes only; the note's length after trimming is checked in the service. */
export class AdminCasesDto implements AdminCasesRequest {
  @IsIn(ADMIN_CASE_KINDS)
  kind!: AdminCaseKind;
}

export class AdminCaseDto implements AdminCaseRequest {
  @IsUUID()
  bookingId!: string;
}

export class DecideHandoffDto implements DecideHandoffRequest {
  @IsUUID()
  bookingId!: string;

  @IsIn(HANDOFF_DECISIONS)
  decision!: HandoffDecision;

  @IsString()
  @MaxLength(ADMIN_NOTE_MAX_LENGTH + 100)
  note!: string;
}

export class DecideDisputeDto implements DecideDisputeRequest {
  @IsUUID()
  bookingId!: string;

  @IsInt()
  @Min(0)
  awardCents!: number;

  @IsString()
  @MaxLength(ADMIN_NOTE_MAX_LENGTH + 100)
  note!: string;
}

export class DecideMessageReportDto implements DecideMessageReportRequest {
  @IsUUID()
  messageId!: string;

  @IsIn(REPORT_ACTIONS)
  action!: ReportAction;

  @IsString()
  @MaxLength(ADMIN_NOTE_MAX_LENGTH + 100)
  note!: string;
}

export class DecideReviewReportDto implements DecideReviewReportRequest {
  @IsUUID()
  reviewId!: string;

  @IsIn(REPORT_ACTIONS)
  action!: ReportAction;

  @IsString()
  @MaxLength(ADMIN_NOTE_MAX_LENGTH + 100)
  note!: string;
}

export class AdminUserDto implements AdminUserRequest {
  @IsUUID()
  userId!: string;
}
