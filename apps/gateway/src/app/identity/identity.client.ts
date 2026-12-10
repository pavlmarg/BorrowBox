import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import {
  GOOGLE_EXCHANGE_TIMEOUT_MS,
  IdentityRpc,
  stripeCallTimeoutMs,
  type IdentityErrorCode,
  type IdentityRpcContract,
} from '@borrowbox/contracts';
import { RPC_TIMEOUT_MS } from '../rpc/rpc.providers';
import { ServiceClient } from '../rpc/service-client';

export const IDENTITY_PROXY = Symbol('IDENTITY_PROXY');

const STATUS: Record<IdentityErrorCode, HttpStatus> = {
  VALIDATION_FAILED: HttpStatus.BAD_REQUEST,
  UNAUTHENTICATED: HttpStatus.UNAUTHORIZED,
  INVALID_CREDENTIALS: HttpStatus.UNAUTHORIZED,
  INVALID_REFRESH_TOKEN: HttpStatus.UNAUTHORIZED,
  REAUTHENTICATION_REQUIRED: HttpStatus.FORBIDDEN,
  EMAIL_TAKEN: HttpStatus.CONFLICT,
  OAUTH_EXCHANGE_FAILED: HttpStatus.BAD_GATEWAY,
  // The user's Google email isn't verified: a refusal, not an upstream failure.
  OAUTH_EMAIL_NOT_VERIFIED: HttpStatus.FORBIDDEN,
  // A bad or old email link: the PWA tells them apart by code.
  TOKEN_INVALID: HttpStatus.BAD_REQUEST,
  TOKEN_EXPIRED: HttpStatus.BAD_REQUEST,
  PASSWORD_NOT_SET: HttpStatus.CONFLICT,
  // Confirming a profile photo with no upload waiting, or before it arrived.
  INVALID_STATE: HttpStatus.CONFLICT,
  // An unknown or erased account's public profile.
  NOT_FOUND: HttpStatus.NOT_FOUND,
  // Suspended by an admin (ADR-0031): no sign-in until it ends.
  ACCOUNT_SUSPENDED: HttpStatus.FORBIDDEN,
  // Admin calls by someone who isn't one, or on another admin.
  FORBIDDEN: HttpStatus.FORBIDDEN,
  // ID verification (ADR-0032): Stripe didn't answer, or a forged webhook.
  PROVIDER_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  INVALID_SIGNATURE: HttpStatus.BAD_REQUEST,
  INTERNAL: HttpStatus.INTERNAL_SERVER_ERROR,
};

/** Typed gateway → Identity client. */
@Injectable()
export class IdentityClient extends ServiceClient<
  IdentityRpcContract,
  IdentityErrorCode
> {
  constructor(
    @Inject(IDENTITY_PROXY) proxy: ClientProxy,
    @Inject(RPC_TIMEOUT_MS) timeoutMs: number,
  ) {
    super({
      name: 'Identity',
      proxy,
      defaultTimeoutMs: timeoutMs,
      statusByCode: STATUS,
      // Derived from Identity's own Google timeouts (libs/contracts), so it
      // always outlasts them.
      timeoutOverridesMs: {
        [IdentityRpc.googleExchange]: GOOGLE_EXCHANGE_TIMEOUT_MS,
        // One Stripe Identity call each (ADR-0032).
        [IdentityRpc.startIdVerification]: stripeCallTimeoutMs(1),
        [IdentityRpc.receiveIdentityWebhook]: stripeCallTimeoutMs(1),
      },
    });
  }
}
