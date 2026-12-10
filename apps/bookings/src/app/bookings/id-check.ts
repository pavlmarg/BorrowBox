import { ID_VERIFICATION_DEPOSIT_CENTS } from '@borrowbox/contracts';

/** Items with a deposit of €150 or more need a verified ID (ADR-0032, V2). */
export function needsIdCheck(depositCents: number): boolean {
  return depositCents >= ID_VERIFICATION_DEPOSIT_CENTS;
}
