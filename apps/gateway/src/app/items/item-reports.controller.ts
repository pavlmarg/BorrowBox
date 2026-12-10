import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '@borrowbox/auth';
import {
  CatalogRpc,
  ITEM_REPORT_DETAILS_MAX_LENGTH,
  ITEM_REPORT_REASONS,
  type ItemReportReason,
} from '@borrowbox/contracts';
import { ApiErrorResponse } from '../api.dto';
import { CatalogClient } from '../catalog/catalog.client';
import { UuidParam } from '../http/params';
import { ReportRateLimit } from '../http/rate-limits';
import { AccessToken, CorrelationId } from '../http/request-context';

export class ReportItemBody {
  @ApiProperty({ enum: ITEM_REPORT_REASONS, enumName: 'ItemReportReason' })
  @IsIn(ITEM_REPORT_REASONS)
  reason!: ItemReportReason;

  @ApiPropertyOptional({
    maxLength: ITEM_REPORT_DETAILS_MAX_LENGTH,
    description: 'Words for the BorrowBox team; no contact details',
  })
  @IsOptional()
  @IsString()
  @MaxLength(ITEM_REPORT_DETAILS_MAX_LENGTH + 100)
  details?: string;
}

/** Reporting a listing to the admin area (ADR-0031). */
@ApiTags('items')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('items')
export class ItemReportsController {
  constructor(private readonly catalog: CatalogClient) {}

  @Post(':itemId/report')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ReportRateLimit()
  @ApiOperation({
    summary: 'Report a listing to the BorrowBox team',
    description: 'Once per person; reporting again changes nothing.',
  })
  @ApiNoContentResponse({ description: 'Reported' })
  @ApiResponse({
    status: 400,
    type: ApiErrorResponse,
    description: 'VALIDATION_FAILED',
  })
  @ApiResponse({
    status: 401,
    type: ApiErrorResponse,
    description: 'UNAUTHENTICATED',
  })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponse,
    description: 'OWN_ITEM',
  })
  @ApiResponse({
    status: 429,
    type: ApiErrorResponse,
    description: 'RATE_LIMITED (20 per hour)',
  })
  async report(
    @UuidParam('itemId') itemId: string,
    @Body() body: ReportItemBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<void> {
    await this.catalog.call(
      CatalogRpc.report,
      { itemId, reason: body.reason, details: body.details },
      { accessToken, correlationId },
    );
  }
}
