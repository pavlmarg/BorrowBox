import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { CurrentUser, RpcAdminGuard, type AuthUser } from '@borrowbox/auth';
import { IdentityRpc, type AdminUserView } from '@borrowbox/contracts';
import { CorrelationIdPipe } from '@borrowbox/service-kit';
import {
  AdminFindUserDto,
  SuspendUserDto,
  UnsuspendUserDto,
} from './admin.dto';
import { AdminService } from './admin.service';

/** The admin area (ADR-0031): admins who signed in within 30 minutes only. */
@Controller()
@UseGuards(RpcAdminGuard)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @MessagePattern(IdentityRpc.adminFindUser)
  find(@Payload('data') dto: AdminFindUserDto): Promise<AdminUserView> {
    return this.admin.find(dto);
  }

  @MessagePattern(IdentityRpc.adminSuspend)
  suspend(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: SuspendUserDto,
    @Payload('correlationId', CorrelationIdPipe) correlationId: string,
  ): Promise<AdminUserView> {
    return this.admin.suspend(user, dto, correlationId);
  }

  @MessagePattern(IdentityRpc.adminUnsuspend)
  unsuspend(
    @CurrentUser() user: AuthUser,
    @Payload('data') dto: UnsuspendUserDto,
    @Payload('correlationId', CorrelationIdPipe) correlationId: string,
  ): Promise<AdminUserView> {
    return this.admin.unsuspend(user, dto, correlationId);
  }
}
