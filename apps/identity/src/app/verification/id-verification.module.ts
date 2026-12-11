import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { IdentityConfig } from '../config';
import {
  ID_VERIFICATION_API,
  SdkIdVerificationApi,
} from './id-verification-api';
import {
  IdVerificationController,
  IdVerificationWebhookController,
} from './id-verification.controller';
import { IdVerificationRedactor } from './id-verification-redactor';
import { IdVerificationService } from './id-verification.service';

/**
 * The ID check with Stripe Identity (ADR-0032). Off (null) without a key,
 * e.g. in tests that don't need it; tests that do override the provider.
 */
@Module({
  controllers: [IdVerificationController, IdVerificationWebhookController],
  providers: [
    {
      provide: ID_VERIFICATION_API,
      inject: [ConfigService],
      useFactory: (config: ConfigService<IdentityConfig, true>) => {
        const key = config.get('STRIPE_IDENTITY_SECRET_KEY', { infer: true });
        const secret = config.get('STRIPE_IDENTITY_WEBHOOK_SECRET', {
          infer: true,
        });
        return key && secret ? new SdkIdVerificationApi(key, secret) : null;
      },
    },
    IdVerificationService,
    IdVerificationRedactor,
  ],
  exports: [IdVerificationRedactor],
})
export class IdVerificationModule {}
