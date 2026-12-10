/**
 * Gateway → Bookings request/response contracts (NestJS TCP, ADR-0005).
 *
 * Plain types only: requests are validated with class-validator in the
 * gateway (HTTP) and again in Bookings (RPC). The caller is identified from
 * `RpcRequest.accessToken`, never from ids in `data`; who may act on a
 * booking is checked inside Bookings.
 */
import type { ProfilePhotoUrls } from '../identity/photos';
import type {
  BookingPeriod,
  BookingPrice,
  BookingStatus,
  BookingView,
} from './bookings';
import type {
  AnswerClaimRequest,
  ClaimResponse,
  ClaimView,
  FileClaimRequest,
} from './claims';
import type {
  ConditionPhotoRef,
  ConditionPhotoUpload,
  ConditionPhotoUploadRequest,
  ConditionPhotoView,
  ConditionPhotosView,
} from './condition-photos';
import type {
  AdminCaseRequest,
  AdminCaseView,
  AdminCasesRequest,
  AdminCasesResponse,
  AdminMessageReportsResponse,
  AdminQueueCounts,
  AdminReviewReportsResponse,
  AdminUserBookings,
  AdminUserRequest,
  DecideDisputeRequest,
  DecideHandoffRequest,
  DecideMessageReportRequest,
  DecideReviewReportRequest,
} from './admin';
import type { HandoffAnswer, HandoffPhase } from './handoff';
import type {
  BookingReviewsView,
  ReplyToReviewRequest,
  ReportReviewRequest,
  ReviewView,
  TrustSignals,
  TrustSignalsRequest,
  UserReviewsRequest,
  UserReviewsResponse,
  WriteReviewRequest,
} from './reviews';

/** Carried in `RpcErrorBody.code` (see `../rpc/rpc.ts`). */
export type BookingsErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  /**
   * Unknown booking, or one the caller isn't part of; unknown or
   * unbookable item for public queries. Existence is never confirmed.
   */
  | 'NOT_FOUND'
  /** The action doesn't fit the booking's status or role, e.g. accepting a cancelled one. */
  | 'INVALID_STATE'
  /**
   * The period breaks a rule: whole hours, 1 hour to 90 days, starting 1 hour
   * to 180 days ahead, within the item's own shortest and longest booking.
   */
  | 'INVALID_PERIOD'
  /** The item isn't open for requests (paused, draft or deleted). */
  | 'ITEM_UNAVAILABLE'
  /** Lenders can't book their own items. */
  | 'OWN_ITEM'
  /** Requesting needs a verified email. */
  | 'EMAIL_NOT_VERIFIED'
  /** The period overlaps a booking that already holds the item. */
  | 'SLOT_TAKEN'
  /** The renter already has an open request or booking for this item that overlaps. */
  | 'DUPLICATE_REQUEST'
  /** The renter already has `BOOKING_OPEN_REQUESTS_MAX` open requests. */
  | 'REQUEST_LIMIT_REACHED'
  /** Accepting a booking with something to pay needs the lender's payouts set up (ADR-0019). */
  | 'PAYOUTS_NOT_SET_UP'
  /** A handoff token or code that isn't one of ours, or not for this booking and phase. */
  | 'TOKEN_INVALID'
  /** A handoff token or code past its 45 seconds, or already used. */
  | 'TOKEN_EXPIRED'
  /** The caller showed this code; the other person has to scan it. */
  | 'NOT_COUNTERPARTY'
  /** Too many wrong handoff codes for this booking; try again later. */
  | 'RATE_LIMITED'
  /** Handoffs can't be checked right now (Redis unreachable); try again shortly. */
  | 'HANDOFF_UNAVAILABLE'
  /** Already `CONDITION_PHOTOS_MAX_PER_PHASE` photos for this handoff (ADR-0027). */
  | 'PHOTO_LIMIT_REACHED'
  /** The booking already has a damage claim (ADR-0028). */
  | 'CLAIM_EXISTS'
  /** The item's deposit needs a verified ID (ADR-0032). */
  | 'ID_VERIFICATION_REQUIRED'
  /** Already reviewed, or the review window is closed (ADR-0030). */
  | 'REVIEW_UNAVAILABLE'
  /** Admin calls (ADR-0031): not an admin, or signed in too long ago. */
  | 'FORBIDDEN'
  | 'REAUTHENTICATION_REQUIRED'
  /** Unexpected failure; details are only in Bookings' logs. */
  | 'INTERNAL';

// --- Requests ---------------------------------------------------------------

export interface BookingRef {
  bookingId: string;
}

/** A period of an item: for a quote, or with a booking id for a request. */
export interface ItemPeriodRequest {
  itemId: string;
  /** ISO-8601 instants on whole hours. */
  start: string;
  end: string;
}

export interface RequestBookingRequest extends ItemPeriodRequest {
  /**
   * A new random UUID chosen by the client, once per request. Sending the
   * same request again returns the existing booking, so retries are safe.
   */
  bookingId: string;
}

export interface QuoteResponse extends Omit<BookingPrice, 'offerId'> {
  itemId: string;
  start: string;
  end: string;
}

export interface BusyPeriodsRequest {
  itemId: string;
}

/**
 * When the item is taken, from now on, earliest first. Only the periods:
 * never who booked them or in which state.
 */
export interface BusyPeriodsResponse {
  periods: BookingPeriod[];
}

export const BOOKING_LIST_LIMIT_DEFAULT = 20;
export const BOOKING_LIST_LIMIT_MAX = 50;

export interface ListBookingsRequest {
  /** The caller's bookings as renter or as lender. */
  role: 'RENTER' | 'LENDER';
  /** Only these statuses; all if omitted. */
  statuses?: BookingStatus[];
  /** From the previous page's `nextCursor`. */
  cursor?: string;
  limit?: number;
}

/** Newest request first. */
export interface ListBookingsResponse {
  bookings: BookingView[];
  nextCursor: string | null;
}

/** The person showing the code asks for a token (ARCHITECTURE.md §5). */
export interface HandoffTokenRequest extends BookingRef {
  phase: HandoffPhase;
}

export interface HandoffTokenResponse {
  /** Goes into the QR code as it is; opaque to the PWA. */
  token: string;
  /** The 6-digit fallback for the same token. */
  code: string;
  expiresAt: string;
  /** Fetch the next token after this many seconds. */
  refreshAfterSeconds: number;
}

/** The other person scanned the QR code, or typed the code. One of the two. */
export interface HandoffScanRequest extends BookingRef {
  token?: string;
  /** With `code`: which handoff it's for. */
  phase?: HandoffPhase;
  code?: string;
}

/** "Did the handoff happen?", after nobody scanned it (ADR-0026). Final. */
export interface HandoffAnswerRequest extends BookingRef {
  phase: HandoffPhase;
  answer: HandoffAnswer;
}

/**
 * Whether the caller has an item out (`PICKED_UP`, `RETURNED`, `DISPUTED`):
 * the gateway refuses account deletion until those finish (ADR-0026).
 */
export interface ActiveRentalsResponse {
  active: boolean;
}

/** Bookings' part of `GET /me/export`. */
export interface BookingsDataExport {
  exportedAt: string;
  /** Bookings' copy of the caller's name and photo (from Identity's events), or null. */
  profile: {
    displayName: string;
    photo: ProfilePhotoUrls | null;
    updatedAt: string;
  } | null;
  /** When Bookings learned the email was verified (requesting needs it), or null. */
  emailVerifiedAt: string | null;
  asRenter: BookingView[];
  asLender: BookingView[];
  /** Pickups and returns the caller showed or scanned, or answered about. */
  handoffs: BookingHandoffExport[];
  /** Condition photos the caller took, with links valid 5 minutes (ADR-0027). */
  conditionPhotos: ConditionPhotoExport[];
  /** Damage claims on the caller's bookings, with only the caller's own texts (ADR-0028). */
  claims: ClaimExport[];
  /** Reviews the caller wrote, and those about them (ADR-0030). */
  reviewsWritten: ReviewView[];
  reviewsReceived: ReviewView[];
  /** Reviews the caller reported. */
  reviewReports: Array<{ reviewId: string; reason: string; at: string }>;
  /** When Bookings learned the ID was verified (ADR-0032), or null. */
  idVerifiedAt: string | null;
}

export interface ClaimExport {
  bookingId: string;
  role: 'RENTER' | 'LENDER';
  amountCents: number;
  status: ClaimView['status'];
  awardCents: number | null;
  filedAt: string;
  resolvedAt: string | null;
  /** The description if the caller is the lender, the reply if the renter. */
  myText: string | null;
}

export interface ConditionPhotoExport {
  bookingId: string;
  phase: HandoffPhase;
  takenAt: string | null;
  urls: ConditionPhotoView['urls'];
}

export interface BookingHandoffExport {
  bookingId: string;
  phase: HandoffPhase;
  /** How it happened: scanned, typed code, or confirmed by answers. */
  method: HandoffMethod | null;
  at: string | null;
  /** The caller's answer to "did it happen?", if they were asked. */
  answer: HandoffAnswer | null;
  answeredAt: string | null;
}

/** How a handoff was recorded. */
export type HandoffMethod =
  'QR' | 'CODE' | 'CONFIRMED' | 'ADMIN' | 'RETURN_SCAN';

// --- Patterns ---------------------------------------------------------------

export const BookingsRpc = {
  // Public (no token needed).
  quote: 'bookings.quote',
  busyPeriods: 'bookings.items.busy',
  // The caller's bookings.
  request: 'bookings.request',
  accept: 'bookings.accept',
  decline: 'bookings.decline',
  cancel: 'bookings.cancel',
  get: 'bookings.get',
  listMine: 'bookings.list',
  // Handoff (ARCHITECTURE.md §5, ADR-0026).
  handoffToken: 'bookings.handoff.token',
  handoffScan: 'bookings.handoff.scan',
  handoffAnswer: 'bookings.handoff.answer',
  activeRentals: 'bookings.me.active-rentals',
  // Condition photos (ADR-0027).
  photoUpload: 'bookings.photos.upload',
  photoConfirm: 'bookings.photos.confirm',
  photoRemove: 'bookings.photos.remove',
  photoList: 'bookings.photos.list',
  // Damage claims (ADR-0028).
  claimFile: 'bookings.claims.file',
  claimWithdraw: 'bookings.claims.withdraw',
  claimAnswer: 'bookings.claims.answer',
  claimGet: 'bookings.claims.get',
  // Reviews and trust (ADR-0030).
  reviewsOfBooking: 'bookings.reviews.of-booking',
  reviewWrite: 'bookings.reviews.write',
  reviewReply: 'bookings.reviews.reply',
  reviewReport: 'bookings.reviews.report',
  // Public (no token needed).
  userReviews: 'bookings.users.reviews',
  trustSignals: 'bookings.users.trust',
  // GDPR.
  exportMe: 'bookings.me.export',
  // The admin area (ADR-0031).
  adminCounts: 'bookings.admin.counts',
  adminCases: 'bookings.admin.cases',
  adminCase: 'bookings.admin.case',
  adminDecideHandoff: 'bookings.admin.handoff.decide',
  adminDecideDispute: 'bookings.admin.dispute.decide',
  adminMessageReports: 'bookings.admin.message-reports',
  adminDecideMessageReport: 'bookings.admin.message-reports.decide',
  adminReviewReports: 'bookings.admin.review-reports',
  adminDecideReviewReport: 'bookings.admin.review-reports.decide',
  adminUser: 'bookings.admin.user',
} as const;

/** Pattern → request/response types, for typed clients and handlers. */
export interface BookingsRpcContract {
  [BookingsRpc.quote]: { request: ItemPeriodRequest; response: QuoteResponse };
  [BookingsRpc.busyPeriods]: {
    request: BusyPeriodsRequest;
    response: BusyPeriodsResponse;
  };
  [BookingsRpc.request]: {
    request: RequestBookingRequest;
    response: BookingView;
  };
  [BookingsRpc.accept]: { request: BookingRef; response: BookingView };
  [BookingsRpc.decline]: { request: BookingRef; response: BookingView };
  [BookingsRpc.cancel]: { request: BookingRef; response: BookingView };
  [BookingsRpc.get]: { request: BookingRef; response: BookingView };
  [BookingsRpc.listMine]: {
    request: ListBookingsRequest;
    response: ListBookingsResponse;
  };
  [BookingsRpc.handoffToken]: {
    request: HandoffTokenRequest;
    response: HandoffTokenResponse;
  };
  [BookingsRpc.handoffScan]: {
    request: HandoffScanRequest;
    response: BookingView;
  };
  [BookingsRpc.handoffAnswer]: {
    request: HandoffAnswerRequest;
    response: BookingView;
  };
  [BookingsRpc.activeRentals]: {
    request: Record<string, never>;
    response: ActiveRentalsResponse;
  };
  [BookingsRpc.photoUpload]: {
    request: ConditionPhotoUploadRequest;
    response: ConditionPhotoUpload;
  };
  [BookingsRpc.photoConfirm]: {
    request: ConditionPhotoRef;
    response: ConditionPhotoView;
  };
  [BookingsRpc.photoRemove]: { request: ConditionPhotoRef; response: void };
  [BookingsRpc.photoList]: {
    request: BookingRef;
    response: ConditionPhotosView;
  };
  [BookingsRpc.claimFile]: { request: FileClaimRequest; response: ClaimView };
  [BookingsRpc.claimWithdraw]: { request: BookingRef; response: ClaimView };
  [BookingsRpc.claimAnswer]: {
    request: AnswerClaimRequest;
    response: ClaimView;
  };
  [BookingsRpc.claimGet]: { request: BookingRef; response: ClaimResponse };
  [BookingsRpc.exportMe]: {
    request: Record<string, never>;
    response: BookingsDataExport;
  };
  [BookingsRpc.reviewsOfBooking]: {
    request: BookingRef;
    response: BookingReviewsView;
  };
  /** REVIEW_UNAVAILABLE once written or after the window. */
  [BookingsRpc.reviewWrite]: {
    request: WriteReviewRequest;
    response: BookingReviewsView;
  };
  /** The reviewed person, once, on a public review. */
  [BookingsRpc.reviewReply]: {
    request: ReplyToReviewRequest;
    response: ReviewView;
  };
  [BookingsRpc.reviewReport]: { request: ReportReviewRequest; response: void };
  [BookingsRpc.userReviews]: {
    request: UserReviewsRequest;
    response: UserReviewsResponse;
  };
  [BookingsRpc.trustSignals]: {
    request: TrustSignalsRequest;
    response: TrustSignals;
  };
  [BookingsRpc.adminCounts]: {
    request: Record<string, never>;
    response: AdminQueueCounts;
  };
  [BookingsRpc.adminCases]: {
    request: AdminCasesRequest;
    response: AdminCasesResponse;
  };
  [BookingsRpc.adminCase]: {
    request: AdminCaseRequest;
    response: AdminCaseView;
  };
  [BookingsRpc.adminDecideHandoff]: {
    request: DecideHandoffRequest;
    response: AdminCaseView;
  };
  [BookingsRpc.adminDecideDispute]: {
    request: DecideDisputeRequest;
    response: AdminCaseView;
  };
  [BookingsRpc.adminMessageReports]: {
    request: Record<string, never>;
    response: AdminMessageReportsResponse;
  };
  [BookingsRpc.adminDecideMessageReport]: {
    request: DecideMessageReportRequest;
    response: void;
  };
  [BookingsRpc.adminReviewReports]: {
    request: Record<string, never>;
    response: AdminReviewReportsResponse;
  };
  [BookingsRpc.adminDecideReviewReport]: {
    request: DecideReviewReportRequest;
    response: void;
  };
  [BookingsRpc.adminUser]: {
    request: AdminUserRequest;
    response: AdminUserBookings;
  };
}

export type BookingsRpcPattern = keyof BookingsRpcContract;
