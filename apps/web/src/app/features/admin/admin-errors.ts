import { HttpErrorResponse } from '@angular/common/http';
import { apiErrorBody, errorCode } from '../../core/api-errors';

/** Codes the admin area explains in its own words (`admin.errors.*`). */
const ADMIN_CODES = [
  'REAUTHENTICATION_REQUIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'INVALID_STATE',
  'VALIDATION_FAILED',
] as const;

export interface AdminError {
  /** The gateway's code, for decisions (sign in again). */
  code: string;
  /** What to show, as a Transloco key. */
  key: string;
}

export function adminError(error: unknown): AdminError {
  const raw =
    error instanceof HttpErrorResponse ? apiErrorBody(error)?.code : undefined;
  if ((ADMIN_CODES as readonly unknown[]).includes(raw)) {
    return { code: raw as string, key: `admin.errors.${raw as string}` };
  }
  const known = errorCode(error);
  return { code: known, key: `errors.${known}` };
}
