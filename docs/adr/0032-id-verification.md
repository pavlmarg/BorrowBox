# ADR-0032: ID verification with Stripe Identity

**Status:** Accepted. Phase 6. ARCHITECTURE had "lender ID verification via Stripe Identity above a deposit threshold (later)"; this turns it around for renters and reuses Stripe Connect's checks for lenders. Stripe Connect stays as in [ADR-0003](0003-stripe-separate-charges-transfers.md) and [ADR-0019](0019-payments-fees-and-policies.md).

## Context
A high deposit is the lender's protection, but the person most likely to disappear with an expensive item is the renter. Lenders are already identified: Stripe Express onboarding checks their identity before they can be paid (KYC). Renters are only an email address. Checking everyone's ID would put off people borrowing a ladder; checking nobody leaves lenders of expensive things exposed. Identity documents are sensitive personal data; BorrowBox shouldn't hold them.

## Decision
- **Who (V1):** renters verify their ID to request an item whose deposit is **€150 or more (V2)** (`ID_VERIFICATION_DEPOSIT_CENTS`); below that nothing changes. Offers (ADR-0018) follow the same rule. Bookings refuses with `403 ID_VERIFICATION_REQUIRED`; the PWA explains and links to Settings. Lenders get the "ID verified" signal from payouts being ready (Stripe's KYC, `payment.account_ready`), without a separate check.
- **Owner (V3):** Identity runs the check with **Stripe Identity**, with its **own restricted test-mode key** (`STRIPE_IDENTITY_SECRET_KEY`, Identity permissions only) and its own webhook endpoint (`/api/webhooks/stripe-identity`, secret `STRIPE_IDENTITY_WEBHOOK_SECRET`). Payments' keys are untouched. Without the key the check is off (`PROVIDER_UNAVAILABLE`). A live key stops the service, like Payments.
- **Flow:** `POST /me/id-verification` (verified email needed) creates a VerificationSession (document + selfie, our user id as the only metadata) and returns Stripe's hosted URL, which comes back to `/settings#verification`. A new start replaces an unfinished check. The webhook is verified against the raw body and processed from Stripe's current state: `verified` sets the status and emits `user.verified.v1` once; `requires_input` lets them try again.
- **Data (V4):** Identity stores only the status (`NONE`/`PENDING`/`REQUIRES_INPUT`/`VERIFIED`), the date and the session id; never names, document numbers, images or Stripe's payloads. Stripe keeps what it collected under its own terms. Replaced checks and erased accounts' checks are **redacted at Stripe** by a worker that retries every 10 minutes until Stripe accepts. The export lists the status and date.
- **Signals:** `user.verified.v1` feeds Bookings' users read model (the request rule and trust signals, [ADR-0030](0030-reviews-and-trust.md)).

## Consequences
- Renters of expensive items take a few minutes once; lenders don't do anything new.
- Stripe Identity costs per check (about €1.50); acceptable at the €150 threshold. Revisit the threshold with real numbers before launch.
- A second Stripe key and webhook to configure locally (`stripe listen` for the `identity.verification_session.*` events).
- Before launch: the privacy notice must name Stripe as processor for the ID check (DPA), and say that the check is required only for high deposits.
