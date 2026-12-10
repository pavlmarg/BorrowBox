import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import {
  CurrentUser,
  RpcAdminGuard,
  RpcJwtAuthGuard,
  type AuthUser,
} from '@borrowbox/auth';
import {
  CatalogRpc,
  type AdminItemReportsResponse,
  type AdminRemovedItemsResponse,
} from '@borrowbox/contracts';
import { CorrelationIdPipe } from '@borrowbox/service-kit';
import {
  DecideItemReportDto,
  ReportItemDto,
  RestoreItemDto,
} from './reports.dto';
import { ReportsService } from './reports.service';

/** Reporting a listing (A9): anyone signed in. */
@Controller()
@UseGuards(RpcJwtAuthGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @MessagePattern(CatalogRpc.report)
  report(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: ReportItemDto,
  ): Promise<void> {
    return this.reports.report(user, dto);
  }
}

/** The admin area's Catalog calls (ADR-0031): admins signed in < 30 min ago. */
@Controller()
@UseGuards(RpcAdminGuard)
export class AdminItemsController {
  constructor(private readonly reports: ReportsService) {}

  @MessagePattern(CatalogRpc.adminItemReports)
  async reported(): Promise<AdminItemReportsResponse> {
    return { reports: await this.reports.reported() };
  }

  @MessagePattern(CatalogRpc.adminDecideItemReport)
  decide(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: DecideItemReportDto,
    @Payload('correlationId', CorrelationIdPipe) correlationId: string,
  ): Promise<void> {
    return this.reports.decide(
      user,
      dto.itemId,
      dto.action,
      dto.note,
      correlationId,
    );
  }

  @MessagePattern(CatalogRpc.adminRemovedItems)
  removed(): Promise<AdminRemovedItemsResponse> {
    return this.reports.removed();
  }

  @MessagePattern(CatalogRpc.adminRestoreItem)
  restore(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: RestoreItemDto,
    @Payload('correlationId', CorrelationIdPipe) correlationId: string,
  ): Promise<void> {
    return this.reports.restore(user, dto.itemId, dto.note, correlationId);
  }
}
