import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { CurrentUser, RpcJwtAuthGuard, type AuthUser } from '@borrowbox/auth';
import { IdentityRpc, type IdVerificationStart } from '@borrowbox/contracts';
import { CorrelationIdPipe } from '@borrowbox/service-kit';
import { IdentityWebhookDto } from './id-verification.dto';
import { IdVerificationService } from './id-verification.service';

/** Starting an ID check: the caller from the re-verified token only. */
@Controller()
@UseGuards(RpcJwtAuthGuard)
export class IdVerificationController {
  constructor(private readonly verification: IdVerificationService) {}

  @MessagePattern(IdentityRpc.startIdVerification)
  start(@CurrentUser() user: AuthUser): Promise<IdVerificationStart> {
    return this.verification.start(user);
  }
}

/** Stripe → gateway → Identity: no token; the signature is the check. */
@Controller()
export class IdVerificationWebhookController {
  constructor(private readonly verification: IdVerificationService) {}

  @MessagePattern(IdentityRpc.receiveIdentityWebhook)
  receive(
    @Payload('data') dto: IdentityWebhookDto,
    @Payload('correlationId', CorrelationIdPipe) correlationId: string,
  ): Promise<void> {
    return this.verification.receiveWebhook(
      dto.payload,
      dto.signature,
      correlationId,
    );
  }
}
