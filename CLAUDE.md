# CLAUDE.md — BorrowBox

Peer-to-peer rental platform for neighbours (Greece/EU launch). Solo developer, portfolio/learning project
that should be able to grow into a real product. Microservices + event-driven design are deliberate learning goals:
don't "simplify" them away, but don't add infrastructure beyond what the docs describe.

Full design (read before any structural change): @docs/ARCHITECTURE.md

ADRs — read the relevant one before touching that area:
- Messaging / RabbitMQ topology → `docs/adr/0001-rabbitmq.md`
- Monorepo layout, DB schemas & roles → `docs/adr/0002-nx-monorepo-schema-per-service.md`
- Anything involving money / Stripe → `docs/adr/0003-stripe-separate-charges-transfers.md`, then `0019-payments-fees-and-policies.md` (onboarding, webhooks, payment timeout, checkout, refunds), then `0020-booking-fees.md` (the fees), then `0021-refunds-and-settlement.md` (refunds, settlement), then `0022-standard-service-agreement.md` (lenders' Stripe agreement), then `0028-damage-claims.md` (damage awards at settlement), then `0031-admin-area.md` (admin decisions, suspensions' cancellations)
- Item locations, maps, photos → `docs/adr/0004-location-fuzzing.md`, then `0007-location-privacy-search.md` (supersedes parts of 0004), then `0011-one-offset-per-place.md` (amends 0007's offset rule), then `0023-further-away-results.md` (search beyond the radius)
- Map tiles, setting item locations → `docs/adr/0008-maps-pin-drop.md`; Explore's map markers → `docs/adr/0014-price-tags-on-explore-map.md`
- Photo uploads and processing → `docs/adr/0009-photo-pipeline.md`, then `0013-wider-photo-formats.md` (formats, browser conversion, camera); profile photos (Identity) → `0024-profile-photos.md`; condition photos (Bookings, private bucket) → `0027-condition-photos.md`
- Public profiles, bios, finding people by name, "More from" → `docs/adr/0025-public-profiles.md`
- QR pickup/return, unscanned handoffs, claim window, erasure during a rental → `docs/adr/0026-handoff.md`
- Item pricing (rate card, free items) and its effects on Bookings/Payments → `docs/adr/0010-flexible-pricing.md`, then `0012-free-items-match-price-limits.md` (search price filter)
- Gateway → service calls (NestJS TCP) → `docs/adr/0005-gateway-service-transport-tcp.md`
- UI kit (Angular Material) → `docs/adr/0006-ui-kit-angular-material.md`
- Booking periods, prices, states, where to meet → `docs/adr/0015-booking-model.md`, then `0029-booking-start-and-units.md` (start time, lengths in whole units)
- Notifications, email, account-security emails and tokens → `docs/adr/0016-notifications-and-email.md`
- Chat (conversations, masking, live delivery) → `docs/adr/0017-in-app-chat.md`; price offers in chat → `docs/adr/0018-price-offers.md`
- Reviews, stars, trust signals → `docs/adr/0030-reviews-and-trust.md`
- Admin area (roles, fresh sign-in, audit, cases, reports, removed listings, suspensions) → `docs/adr/0031-admin-area.md`
- ID verification (Stripe Identity, the €150 deposit rule) → `docs/adr/0032-id-verification.md`

---

## Current phase

**Phase 6 – Trust & Social** (update this line as phases complete; see roadmap in `README.md`): reviews, trust score, ID verification, and the admin area (deciding damage claims, reported messages and listings, suspensions). Phases 3–5 are done, backend and PWA. Earlier phases' follow-ups are listed in the roadmap.

- Only build what the current phase needs. If a task seems to require a later-phase feature, stop and ask.
- Messaging and Reviews start as modules inside `apps/bookings` until their event contracts settle.

## How to work

1. **Plan first.** For anything touching more than one file, state the plan (files, events, schema changes) and wait for approval.
2. **Small, reviewable diffs.** One concern per change. Don't reformat or refactor unrelated code.
3. **Ask before** adding a dependency, a new service/app, a new infrastructure container, or changing an ADR decision.
4. **If you deviate from an ADR,** say so explicitly and draft a new ADR in `docs/adr/` (next number, same format: Status / Context / Decision / Consequences) instead of silently diverging.
5. **Verify before claiming done:** run lint, tests and build for affected projects and report the results honestly, including failures.
6. **Keep docs in sync.** If behaviour described in `docs/ARCHITECTURE.md` changes, update it in the same change.

## Commands

- First time: `npm ci`, then `cp infra/.env.example infra/.env` (host ports are overridable there)
- Start infra: `docker compose -f infra/docker-compose.yml up -d --wait`
- Affected checks: `npx nx affected -t lint test build` (Docker must be running: integration tests use Testcontainers)
- Single project: `npx nx test <project>`, `npx nx serve <project>` (apps need `apps/<app>/.env`; see README "Running the apps")
- Backfill a newly started service's read models: `npx nx run identity:republish-users` (or `republish-registered`, with emails, for Notifications), `npx nx run catalog:republish-items`, `npx nx run payments:republish-accounts` (safe to repeat)
- Stripe webhooks locally (test mode, Stripe CLI): `stripe listen --forward-to localhost:3000/api/webhooks/stripe --forward-connect-to localhost:3000/api/webhooks/stripe-connect`; put the printed `whsec_…` in both webhook secrets of `apps/payments/.env`
- After changing gateway endpoints: `npx nx run gateway:openapi`, then `npx nx run web:api-client` (a test fails if `openapi.json` drifts)
- Node ≥ 22.22.3 (`.nvmrc`); Angular 22 and Testcontainers need it
- Formatting: `npx nx format:write` (Markdown is excluded on purpose)
- Observability profile: `infra/docker-compose.observability.yml` — not created yet (Phase 7)

## Shared libs (use these, don't re-implement)

- `@borrowbox/contracts` — `defineEvent`, `createEnvelope`, `EVENTS_EXCHANGE`; one definition per event version.
- `@borrowbox/outbox` — `addToOutbox(tx, envelope)`, `OutboxRelay`, `handleOnce(ds, consumer, envelope, fn)`, `CreateOutboxTables…` migration.
- `@borrowbox/messaging` — `EventBus` (subscribe with retry queues + DLQ; `publish` only from the relay).
- `@borrowbox/auth` — `createAccessTokenSigner` (Identity only), `createAccessTokenVerifier`, `AuthModule`, `JwtAuthGuard`, `@CurrentUser()`. Keys: `node tools/gen-jwt-keys.mjs`.
- `@borrowbox/auth` also provides `RpcJwtAuthGuard` for services; `@CurrentUser()` works for HTTP and RPC.
- `@borrowbox/contracts` also holds RPC contracts (`<Service>Rpc`, `<Service>RpcContract`, `RpcRequest`, `RpcErrorBody`) and shared input rules (`isValidPassword`, length limits) used by the PWA, the gateway and services.
- `@borrowbox/service-kit` — a service's plumbing: `BaseServiceConfig`, `DatabaseModule.forRoot(MIGRATIONS)`, `EventsModule`, `parsePayload()` (runtime check of incoming events), `ServiceError` + `RpcErrorFilter`, `runService()` (with one-off `tasks`); `@borrowbox/service-kit/testing` has `startServiceHarness()` for service harnesses.
- `@borrowbox/mailer` — `createMailer(config)` (SMTP via nodemailer; disabled without a host) and `renderEmail()` (the shared, HTML-escaped layout). Used by Identity and Notifications.
- `@borrowbox/testing` — `startPostgres()` (real per-service roles), `startRabbitMq()`, `startRedis()`, `startMailpit()`. Spec files only (lint-enforced).

## Non-negotiable invariants

### Service boundaries & data
- Each service owns exactly one Postgres schema and DB role. **Never** read or write another service's schema.
- Need another service's data? Build a local read model from events (e.g. Bookings keeps item title / lender id / deposit from `item.*`).
- Services **never** call each other synchronously during a business flow. Gateway → service RPC is only for queries and user-initiated commands.
- The gateway is stateless and owns no data.

### Events
- Every state change and its event are written in **one DB transaction** to `<schema>.outbox`. Never publish to RabbitMQ directly from business code.
- Every consumer is idempotent: record `event_id` in `<schema>.processed_events` in the same transaction as the side effect.
- Exchange `borrowbox.events`, routing keys versioned: `<aggregate>.<event>.v<N>`.
- All event and DTO types live in `libs/contracts`. Never make a breaking change to an existing version — add `v2` and support both until consumers migrate.
- Use the standard envelope: `{ eventId, type, version, occurredAt, correlationId, causationId, payload }`.

### Bookings
- State changes only through the state machine in ARCHITECTURE.md §4. No direct status updates elsewhere.
- Keep the DB exclusion constraint that prevents double-booking; don't replace it with app-level checks.
- BullMQ delayed jobs (expiry, claim window) must re-check current state before acting.
- QR handoff: follow §5 exactly (Ed25519-signed token, 45 s expiry, single-use nonce via Redis `SET NX`, scanner must be the counterparty).

### Payments (money is high-risk — go slowly)
- Store amounts as **integer cents, EUR**. No floats for money.
- One PaymentIntent per booking (`rent + deposit + fee`) with `transfer_group = booking_<id>`. Transfers and refunds happen only in response to booking events.
- Stripe webhooks: verify the signature against the **raw body**, store in `payments.stripe_events` (unique on Stripe event id), process asynchronously.
- Use Stripe **test mode** only. Never hard-code keys; never log full Stripe payloads containing personal data.

### Privacy & security (GDPR)
- Endpoints return `location_public` only — never `location`, except to the item's owner. Renters never get the exact point, whatever the booking state; they arrange where to meet (ADR-0015).
- Account-security tokens (email verification, password reset) never leave Identity: no events, outbox rows or logs (ADR-0016).
- Every uploaded photo goes through the media worker (EXIF/GPS stripped) before it's served.
- Never log passwords, tokens, full addresses, or payment details.
- Service error messages (`RpcErrorBody.message`) are passed through the gateway to the browser: never put personal data, input values or internals in them.
- New personal data must be covered by `GET /me/export` and the `user.deletion_requested` handler for that service.
- Validate all input with `class-validator`; resource-level authorization lives in the owning service.
- Secrets come from env / Docker secrets. Never commit `.env` files or credentials.

### Frontend (Angular PWA)
- Standalone components, Signals, NgRx SignalStore per feature, lazy-loaded feature routes.
- Use the API client generated from the gateway's OpenAPI spec; don't hand-write HTTP calls to the gateway.
- No hard-coded user-facing strings: add Transloco keys in **both Greek and English**. EUR formatting, `el-GR` locale.
- Maps never show a precise pin. Item pages show a circle at the fuzzed location; Explore's map shows price tags there, with the circle on hover (`docs/adr/0014-price-tags-on-explore-map.md`).

## Testing

- Unit tests (Jest) for domain logic, especially state machines, pricing and refunds.
- Integration tests with **Testcontainers** for anything touching Postgres, RabbitMQ or Redis. No mocks for the outbox/consumer path.
- For each new event: test the publisher writes the outbox row, and the consumer is idempotent (same event twice → one side effect).

## Open decisions — ask, don't pick

These are inconsistent or undecided in the docs. Raise them when they become relevant:
- None open right now.

Resolved: gateway → service transport is NestJS TCP (ADR-0005); UI kit is Angular Material (ADR-0006); location fuzzing and search (ADR-0007); map tiles and no geocoding (ADR-0008).

## Stop and ask when

- A change touches money movement, auth/tokens, or personal data handling.
- A migration would drop or rewrite existing data.
- The task conflicts with an ADR or this file.
- You're unsure which service owns something.
