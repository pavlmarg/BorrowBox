import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type { IdentityWebhookRequest } from '@borrowbox/contracts';

/** The raw body as Stripe signed it, and its `Stripe-Signature` header. */
export class IdentityWebhookDto implements IdentityWebhookRequest {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100_000)
  payload!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  signature!: string;
}
