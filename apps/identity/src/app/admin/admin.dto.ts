import {
  IsEmail,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  ADMIN_NOTE_MAX_LENGTH,
  SUSPENSION_REASONS,
  type AdminFindUserRequest,
  type SuspendUserRequest,
  type SuspensionReason,
  type UnsuspendUserRequest,
} from '@borrowbox/contracts';

/** Shape only; exactly one of the two and the note's length in AdminService. */
export class AdminFindUserDto implements AdminFindUserRequest {
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class SuspendUserDto implements SuspendUserRequest {
  @IsUUID()
  userId!: string;

  @IsIn(SUSPENSION_REASONS)
  reason!: SuspensionReason;

  @IsString()
  @MaxLength(ADMIN_NOTE_MAX_LENGTH + 100)
  note!: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  until?: string;
}

export class UnsuspendUserDto implements UnsuspendUserRequest {
  @IsUUID()
  userId!: string;

  @IsString()
  @MaxLength(ADMIN_NOTE_MAX_LENGTH + 100)
  note!: string;
}
