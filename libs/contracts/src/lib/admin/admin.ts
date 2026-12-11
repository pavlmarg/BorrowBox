/**
 * The admin area (ADR-0031): who is an admin, how fresh their sign-in must
 * be, and the note every admin action carries. Plain types and pure rules,
 * shared by `libs/auth`, the gateway, the services and the PWA.
 */

export const USER_ROLES = ['USER', 'ADMIN'] as const;
/** Carried in the access token; only `identity:make-admin` gives `ADMIN`. */
export type UserRole = (typeof USER_ROLES)[number];

/**
 * Admin actions need a sign-in this recent (ADR-0031, A2): a stolen admin
 * session is only useful for this long.
 */
export const ADMIN_REAUTH_MINUTES = 30;

/**
 * Every admin action carries a note: the audit trail's reason and, where a
 * person is affected, the statement of reasons they're emailed (EU DSA).
 */
export const ADMIN_NOTE_MIN_LENGTH = 10;
export const ADMIN_NOTE_MAX_LENGTH = 1000;

/** The most entries an admin list returns (oldest first: work through them). */
export const ADMIN_LIST_LIMIT = 50;

/** What an admin does with a report. */
export const REPORT_ACTIONS = ['DISMISS', 'REMOVE'] as const;
export type ReportAction = (typeof REPORT_ACTIONS)[number];

/** Why an admin call is refused, as far as the caller is concerned. */
export type AdminAccess = 'OK' | 'FORBIDDEN' | 'REAUTHENTICATION_REQUIRED';

/**
 * Whether `user` may use the admin area now: an admin who signed in within
 * `ADMIN_REAUTH_MINUTES`. Checked by the gateway and again by each service.
 */
export function adminAccess(
  user: { role: UserRole; authTime: Date },
  now: Date = new Date(),
): AdminAccess {
  if (user.role !== 'ADMIN') return 'FORBIDDEN';
  const ageMs = now.getTime() - user.authTime.getTime();
  return ageMs <= ADMIN_REAUTH_MINUTES * 60_000
    ? 'OK'
    : 'REAUTHENTICATION_REQUIRED';
}

/** The note after trimming, or null if it's too short or too long. */
export function adminNote(note: string): string | null {
  const trimmed = note.trim();
  return trimmed.length >= ADMIN_NOTE_MIN_LENGTH &&
    trimmed.length <= ADMIN_NOTE_MAX_LENGTH
    ? trimmed
    : null;
}

/** Every admin request that changes something carries a note. */
export interface AdminNoteRequest {
  note: string;
}
