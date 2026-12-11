import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
  type RawBodyRequest,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExcludeController,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { JwtAuthGuard } from '@borrowbox/auth';
import { IdentityRpc } from '@borrowbox/contracts';
import { ApiErrorResponse } from '../api.dto';
import { apiError } from '../http/api-error';
import { StripeLinkRateLimit } from '../http/rate-limits';
import { AccessToken, CorrelationId } from '../http/request-context';
import { IdentityClient } from '../identity/identity.client';

export class IdVerificationStartResponse {
  @ApiProperty({
    description:
      "Stripe's ID check; it comes back to /settings#verification. Single use.",
  })
  url!: string;
}

/**
 * ID verification (ADR-0032): Stripe Identity, run by Identity with its own
 * restricted key. Needed to book items with a deposit of €150 or more.
 */
@ApiTags('account')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('me')
export class IdVerificationController {
  constructor(private readonly identity: IdentityClient) {}

  @Post('id-verification')
  @HttpCode(HttpStatus.OK)
  @StripeLinkRateLimit()
  @ApiOperation({
    summary: 'Start (or restart) the ID check',
    description: 'A new check replaces an unfinished one.',
  })
  @ApiOkResponse({ type: IdVerificationStartResponse })
  @ApiResponse({
    status: 401,
    type: ApiErrorResponse,
    description: 'UNAUTHENTICATED',
  })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponse,
    description: 'INVALID_STATE (already verified)',
  })
  @ApiResponse({
    status: 429,
    type: ApiErrorResponse,
    description: 'RATE_LIMITED (10 per minute)',
  })
  @ApiResponse({
    status: 503,
    type: ApiErrorResponse,
    description: 'PROVIDER_UNAVAILABLE (Stripe), SERVICE_UNAVAILABLE',
  })
  start(
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<IdVerificationStartResponse> {
    return this.identity.call(
      IdentityRpc.startIdVerification,
      {},
      { accessToken, correlationId },
    );
  }
}

/**
 * Stripe Identity's webhook: the raw body and signature go to Identity,
 * which verifies them with its own secret. Like Payments' webhooks: not
 * rate limited and not in the OpenAPI spec.
 */
@ApiExcludeController()
@SkipThrottle()
@Controller('webhooks')
export class IdentityWebhooksController {
  constructor(private readonly identity: IdentityClient) {}

  @Post('stripe-identity')
  @HttpCode(HttpStatus.OK)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
    @CorrelationId() correlationId: string,
  ): Promise<{ received: true }> {
    // Stripe signs these exact bytes; the parsed JSON is never used.
    if (!req.rawBody?.length || !signature) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Expected a signed JSON body',
      );
    }
    await this.identity.call(
      IdentityRpc.receiveIdentityWebhook,
      { payload: req.rawBody.toString('utf8'), signature },
      { correlationId },
    );
    return { received: true };
  }
}
