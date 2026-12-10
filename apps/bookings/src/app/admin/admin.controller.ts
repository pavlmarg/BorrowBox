import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { CurrentUser, RpcAdminGuard, type AuthUser } from '@borrowbox/auth';
import {
  BookingsRpc,
  type AdminCaseView,
  type AdminCasesResponse,
  type AdminMessageReportsResponse,
  type AdminQueueCounts,
  type AdminReviewReportsResponse,
  type AdminUserBookings,
} from '@borrowbox/contracts';
import { CorrelationIdPipe } from '@borrowbox/service-kit';
import {
  AdminCaseDto,
  AdminCasesDto,
  AdminUserDto,
  DecideDisputeDto,
  DecideHandoffDto,
  DecideMessageReportDto,
  DecideReviewReportDto,
} from './admin.dto';
import { AdminService } from './admin.service';

/** The admin area's Bookings calls (ADR-0031): admins signed in < 30 min ago. */
@Controller()
@UseGuards(RpcAdminGuard)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @MessagePattern(BookingsRpc.adminCounts)
  counts(): Promise<AdminQueueCounts> {
    return this.admin.counts();
  }

  @MessagePattern(BookingsRpc.adminCases)
  async cases(
    @Payload('data') dto: AdminCasesDto,
  ): Promise<AdminCasesResponse> {
    return { cases: await this.admin.cases(dto.kind) };
  }

  @MessagePattern(BookingsRpc.adminCase)
  case(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: AdminCaseDto,
  ): Promise<AdminCaseView> {
    return this.admin.case(user, dto.bookingId);
  }

  @MessagePattern(BookingsRpc.adminDecideHandoff)
  decideHandoff(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: DecideHandoffDto,
    @Payload('correlationId', CorrelationIdPipe) correlationId: string,
  ): Promise<AdminCaseView> {
    return this.admin.decideHandoff(
      user,
      dto.bookingId,
      dto.decision,
      dto.note,
      correlationId,
    );
  }

  @MessagePattern(BookingsRpc.adminDecideDispute)
  decideDispute(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: DecideDisputeDto,
    @Payload('correlationId', CorrelationIdPipe) correlationId: string,
  ): Promise<AdminCaseView> {
    return this.admin.decideDispute(
      user,
      dto.bookingId,
      dto.awardCents,
      dto.note,
      correlationId,
    );
  }

  @MessagePattern(BookingsRpc.adminMessageReports)
  async messageReports(
    @CurrentUser() user: AuthUser,
  ): Promise<AdminMessageReportsResponse> {
    return { reports: await this.admin.messageReports(user) };
  }

  @MessagePattern(BookingsRpc.adminDecideMessageReport)
  decideMessageReport(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: DecideMessageReportDto,
    @Payload('correlationId', CorrelationIdPipe) correlationId: string,
  ): Promise<void> {
    return this.admin.decideMessageReport(
      user,
      dto.messageId,
      dto.action,
      dto.note,
      correlationId,
    );
  }

  @MessagePattern(BookingsRpc.adminReviewReports)
  async reviewReports(): Promise<AdminReviewReportsResponse> {
    return { reports: await this.admin.reviewReports() };
  }

  @MessagePattern(BookingsRpc.adminDecideReviewReport)
  decideReviewReport(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: DecideReviewReportDto,
    @Payload('correlationId', CorrelationIdPipe) correlationId: string,
  ): Promise<void> {
    return this.admin.decideReviewReport(
      user,
      dto.reviewId,
      dto.action,
      dto.note,
      correlationId,
    );
  }

  @MessagePattern(BookingsRpc.adminUser)
  user(@Payload('data') dto: AdminUserDto): Promise<AdminUserBookings> {
    return this.admin.user(dto.userId);
  }
}
