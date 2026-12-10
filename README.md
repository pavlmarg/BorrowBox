# BorrowBox

> Working titles considered: *Daneizo* (from Greek "δανείζω", to lend) / *LendLocal*. **BorrowBox** is the project name used throughout the codebase.

A peer-to-peer rental platform designed to let neighbors borrow infrequently used household items and tools (power drills, ladders, seasonal gear) instead of buying them. Built with a focus on hyper-local community trust and dynamic QR code handoffs.

Launch market: **Greece / EU** (GDPR, PSD2/SCA and DAC7 are considered in the design).

## 🏗 Tech Stack

**Frontend**
*   **Framework:** Angular (Standalone Components, Signals, NgRx SignalStore)
*   **Type:** Progressive Web App (PWA) for mobile camera/QR access
*   **Maps:** MapLibre GL + MapTiler tiles (OpenStreetMap data); item locations are set by dropping a pin, with no address geocoding
*   **i18n:** Greek & English

**Backend (Event-Driven Microservices)**
*   **Framework:** NestJS in an **Nx monorepo**
*   **Messaging:** RabbitMQ (asynchronous events, transactional outbox)
*   **Database:** PostgreSQL with **PostGIS** (one schema per service)
*   **Caching / Real-time / Jobs:** Redis (Socket.IO adapter, pub/sub, BullMQ delayed jobs)
*   **Object storage:** SeaweedFS (S3-compatible) locally, Cloudflare R2 in production
*   **Payments:** Stripe Connect Express (separate charges & transfers, refundable deposits)
*   **Identity verification:** Stripe Identity
*   **Observability:** OpenTelemetry, Grafana / Loki / Tempo / Prometheus

## 🏛 System Architecture

The backend runs as event-driven microservices behind a single API gateway. Services own their data and communicate asynchronously through RabbitMQ, so a failure in one service doesn't cascade to the others.

| Service | Responsibility |
|---|---|
| **API Gateway (BFF)** | Single public entry point: JWT validation, rate limiting, response aggregation, WebSocket hub |
| **Identity** | Accounts, auth (JWT + rotating refresh tokens), profiles, ID verification, GDPR export/delete |
| **Catalog** | Items, photos, pricing & deposits, geospatial + full-text search, location fuzzing |
| **Bookings** | Availability, booking state machine, QR handoff tokens, condition photos |
| **Payments** | Stripe Connect onboarding, payments, transfers, deposit refunds/claims, webhooks |
| **Messaging** | Per-booking renter ↔ lender chat |
| **Notifications** | Email, Web Push, in-app notifications (event consumer only) |
| **Reviews / Trust** | Two-sided reviews and trust score |

📐 Full design: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Key decisions are recorded in [`docs/adr/`](docs/adr).

## 🗺 Roadmap

*   [x] System architecture defined
*   [x] **Phase 0 – Foundation:** Nx workspace, Docker Compose (Postgres/PostGIS, RabbitMQ, Redis, SeaweedFS, Mailpit), shared libs, CI
*   [x] **Phase 1 – Identity & Gateway:** register / login / refresh, Google sign-in, profile, GDPR export & deletion, Angular auth screens
    *   Follow-ups:
        *   ~~Publish a `user.profile_updated` event for Notifications' read model (Phase 3).~~ Done in Phase 2 (Catalog needs lender names).
        *   ~~Change / set password in the profile (also for Google-only accounts that want email + password sign-in), confirmed by an email link (Phase 3, needs Notifications).~~ Done in Phase 3: Identity sends its own security emails (ADR-0016); Google-only accounts set a password through a reset link. The PWA's pages come with Phase 3's web step.
        *   ~~Email verification and password reset (Phase 3, needs Notifications). Unverified accounts can sign in and browse, but listing, booking and messaging require a verified email. (Until verification exists, Phase 2 lets unverified accounts list items; Phase 3 enforces the rule.)~~ Done in Phase 3 for listing and booking: publishing items and requesting bookings need a verified email (items already published stay). Messaging enforces it when it's built.
        *   Terms of Service / Privacy Policy pages, and recorded acceptance at sign-up — including the first Google sign-in that creates an account (GDPR).
        *   Upgrade to NestJS 12 once `@nx/nest` supports it.
*   [x] **Phase 2 – Catalog:** item CRUD, photo upload, geo search + map, fuzzed locations, and the PWA's Explore, item page, listing wizard and My items
    *   Follow-ups:
        *   ~~Identity and Catalog share copied service boilerplate (config, database, events, RPC errors, test harness). Move it into a shared lib when Bookings, the third service, arrives (Phase 3).~~ Done in Phase 3 (`libs/service-kit`).
        *   A managed Postgres in production needs `CREATE EXTENSION postgis` run by an admin; locally the PostGIS image does it (Phase 7).
        *   ~~Search as you type sends a request per pause in typing: give `catalog.items.suggest`'s gateway endpoint its own, higher rate limit (step 11).~~ Done in step 11 (300 per minute).
        *   Greek word forms: Postgres' Greek stemmer gives some forms of a word different stems (e.g. "μπαταρίας" vs "μπαταρία"), so typing one full form can miss the other. Partial words match both. Revisit if users notice (e.g. a Greek dictionary or `pg_trgm`).
        *   Suggestions check each typed word per item rather than through the full-text index. Fine for a neighbourhood's items; if it gets slow at scale, build one prefix `tsquery` and use the GIN index.
        *   ~~"More from this lender" on item pages: Phase 6 (Trust), with reviews. Not a people search: names are never searchable.~~ Done after Phase 4's web pass (ADR-0025): "More from" on item pages, and lenders (only) can be found by name in Explore's search bar.
        *   The production Docker image must use a base image `sharp` ships binaries for (e.g. Debian slim; Alpine needs the musl build) (Phase 7).
        *   Production CSP for maps: `connect-src` and `img-src` must allow `https://api.maptiler.com`; MapLibre's worker is served from our own origin, so `worker-src 'self'` is enough. The deployment writes the PWA's `config.json` with the production MapTiler key, restricted to the production domain (Phase 7).
        *   Paid extra listing slots (e.g. packs of 5 or 10 beyond the free 10 items): after Phase 4 (Payments), and only after an ADR on pricing, one-off vs subscription, what happens to items over the limit when it ends, refunds and EU VAT.
        *   ~~Explore's featured carousel shows the newest items nearby for now; rank it by bookings once they exist (Phase 3).~~ Done in Phase 3: the most booked in the last 90 days first, counted from `booking.accepted` / `booking.confirmed`.
        *   ~~Profile photos: "Change photo" is a placeholder and avatars are a silhouette. Uploading one reuses the photo pipeline (ADR-0009) and must be covered by export and deletion (GDPR).~~ Done after Phase 4's web pass (ADR-0024): Identity runs the pipeline with its own storage key; export and erasure cover it. Public profiles with bios, "More from" and finding lenders by name followed (ADR-0025).
        *   Item titles and descriptions are searched in the language they were written in. If cross-language search matters, first add a hint in the listing wizard ("add the English name too"); machine translation would mean a new data processor (GDPR) and an ADR.
        *   Price tags on Explore's map (ADR-0014): revisit if users take them for exact addresses.
        *   ~~CI speed-up: cache `.nx/cache` and pre-pull the Testcontainers images in GitHub Actions.~~ Done in Phase 3.
*   [x] **Phase 3 – Bookings:** availability, request / accept / decline, state machine, email notifications, in-app chat with price offers, and the PWA's booking, bookings, chat and email-link pages
*   [x] **Phase 4 – Payments:** Stripe Connect onboarding, checkout, webhooks, transfers & refunds (test mode) ([ADR-0019](docs/adr/0019-payments-fees-and-policies.md)–[0022](docs/adr/0022-standard-service-agreement.md)), and the PWA's payment and payouts pages
    *   Built alongside the web pass: dark mode, profile photos ([ADR-0024](docs/adr/0024-profile-photos.md)), public profiles and bios ([ADR-0025](docs/adr/0025-public-profiles.md)), a sectioned Settings page.
    *   ~~Until Phase 5, nothing emits `booking.completed`, so settlement only runs when that event is published by hand.~~ Phase 5's handoff emits it after the return and the 48 h claim window (ADR-0026).
*   [x] **Phase 5 – Handoff:** QR pickup/return protocol, unconfirmed handoffs, condition photos, the 48 h claim window and damage claims ([ADR-0026](docs/adr/0026-handoff.md)–[0028](docs/adr/0028-damage-claims.md)), and the PWA's handoff screen and the photo and claim parts of the booking page
    *   Built alongside: bookings from the next whole hour and in whole units of the smallest rate ([ADR-0029](docs/adr/0029-booking-start-and-units.md)), "Book again", an early-return hint.
    *   ~~Until Phase 6's admin area, contested claims are decided with a development command, and handoffs under review wait for a return scan.~~ Phase 6's admin area decides both (ADR-0031).
    *   The `messaging` test "rejects publish after publishTimeoutMs" can fail under a full parallel run and passes alone; make it less timing-sensitive (Phase 7).
*   [ ] **Phase 6 – Trust & Social:** reviews and trust signals ([ADR-0030](docs/adr/0030-reviews-and-trust.md)), the admin area: handoffs under review, damage claims, reported messages, reviews and listings, suspensions ([ADR-0031](docs/adr/0031-admin-area.md)), and ID verification for high deposits ([ADR-0032](docs/adr/0032-id-verification.md))
    *   Backend and PWA built on `phase-6/trust-social`: reviews and stars, reporting listings and reviews, the ID check in Settings, and the admin area at `/admin`.
*   [ ] **Phase 7 – Hardening:** observability stack, e2e tests, VPS deployment

## 🚀 Getting Started

**Prerequisites:** Node.js 22.22.3 or newer 22.x (see `.nvmrc`; Angular 22 and Testcontainers need it), Docker (Docker Desktop on Windows/macOS).

```sh
npm ci

# Local infrastructure: Postgres+PostGIS, RabbitMQ, Redis, SeaweedFS (S3), Mailpit
cp infra/.env.example infra/.env      # then change the passwords
docker compose -f infra/docker-compose.yml up -d --wait

# Lint, test and build what changed (integration tests start their own containers)
npx nx affected -t lint test build
```

| Service | Default address |
|---|---|
| Postgres | `localhost:5432` (one role + schema per service, see `infra/postgres/init`) |
| RabbitMQ | `localhost:5672`, management UI http://localhost:15672 |
| Redis | `localhost:6379` |
| S3 (SeaweedFS) | http://localhost:8333: private `borrowbox-uploads` and public-read `borrowbox-public` buckets, created by the one-shot `storage-init` container (see `infra/storage`) |
| Mailpit | SMTP `localhost:1025`, UI http://localhost:8025 |

Ports can be changed in `infra/.env` if they clash with something already running.

> **Upgrading an existing `infra/.env`** (Phase 2): the single `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` / `S3_BUCKET` were replaced by admin and catalog keys and two buckets. Copy the `S3_*` block from `infra/.env.example`, then run `docker compose -f infra/docker-compose.yml up -d --wait` again.
>
> **Phase 5 (condition photos):** add `S3_BOOKINGS_ACCESS_KEY_ID`, `S3_BOOKINGS_SECRET_ACCESS_KEY` and `S3_EVIDENCE_BUCKET` from `infra/.env.example` to `infra/.env`, rerun the same command (it creates the evidence bucket), and add the `S3_*` lines of `apps/bookings/.env.example` to `apps/bookings/.env`.

> **Upgrading an existing Postgres volume** (Phase 3): Bookings needs the `btree_gist` extension, which the init script only creates on an empty volume. Add it once:
> `docker compose -f infra/docker-compose.yml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "CREATE EXTENSION IF NOT EXISTS btree_gist"'`

### Running the apps

```sh
# 1. Config for each app (gitignored). Use the passwords from infra/.env.
cp apps/identity/.env.example apps/identity/.env
cp apps/catalog/.env.example apps/catalog/.env
cp apps/bookings/.env.example apps/bookings/.env
cp apps/notifications/.env.example apps/notifications/.env
cp apps/payments/.env.example apps/payments/.env
cp apps/gateway/.env.example apps/gateway/.env

# 2. Token signing keys: paste all three lines into apps/identity/.env, and
#    only JWT_KEY_ID + JWT_PUBLIC_KEY into the catalog, bookings, notifications, payments and gateway .env files.
node tools/gen-jwt-keys.mjs

# 3. Set COOKIE_SECRET in apps/gateway/.env (32+ random characters):
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"

# 4. Maps (optional): copy the PWA's runtime config and put your MapTiler key in it.
#    Without it, maps show "map unavailable" and everything else works.
cp apps/web/public/config.example.json apps/web/public/config.json

# 5. Start them (one terminal each)
npx nx serve identity   # TCP :4001, runs DB migrations in dev
npx nx serve catalog    # TCP :4002, runs DB migrations in dev; needs Redis + SeaweedFS (photo pipeline)
npx nx serve bookings   # TCP :4003, runs DB migrations in dev; needs Redis (expiry and chat jobs, live chat)
npx nx serve notifications  # TCP :4004, runs DB migrations in dev; emails go to Mailpit (http://localhost:8025)
npx nx serve payments   # TCP :4005, runs DB migrations in dev; needs Stripe test keys (see below)
npx nx serve gateway    # http://localhost:3000/api (Swagger UI at /api/docs)
npx nx serve web        # http://localhost:4200 (proxies /api to the gateway)
```

Google sign-in is optional. To enable it, create a "Web application" OAuth client in Google Cloud Console
with redirect URI `http://localhost:4200/api/auth/google/callback`. Put `GOOGLE_CLIENT_ID` in both `.env`
files and `GOOGLE_CLIENT_SECRET` in Identity's only. Left empty, Google sign-in stays disabled.

#### Payments and Stripe (test mode)

Payments only ever uses Stripe's **test mode**: a live key stops it from starting ([ADR-0019](docs/adr/0019-payments-fees-and-policies.md)).

1. Create a Stripe account, switch the dashboard to **Test mode**, and enable **Connect** (Settings → Connect) with Express accounts.
2. Put the test secret key (Developers → API keys, `sk_test_…`) in `STRIPE_SECRET_KEY` in `apps/payments/.env`.
3. Install the [Stripe CLI](https://docs.stripe.com/stripe-cli), run `stripe login`, then forward both webhook routes to the gateway:
   ```sh
   stripe listen --forward-to localhost:3000/api/webhooks/stripe \
                 --forward-connect-to localhost:3000/api/webhooks/stripe-connect
   ```
   Put the `whsec_…` it prints in both `STRIPE_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET` (locally they're the same).
4. Signed in with a verified email, `POST /api/me/payouts/onboarding` returns a Stripe link. Stripe's test onboarding takes the test data from [Stripe's Connect testing docs](https://docs.stripe.com/connect/testing) (test phone numbers, verification codes and bank accounts); nothing real is needed.

In a deployment, register two webhook endpoints in the dashboard (`/api/webhooks/stripe` with "Your account" events, at least `payment_intent.succeeded`, `.payment_failed`, `.processing`, `.canceled`, `refund.updated` and `refund.failed`; `/api/webhooks/stripe-connect` with "Connected accounts" events, at least `account.updated`); each has its own signing secret.

**Live run with Stripe test mode** (once, before pushing Phase 4; the PWA's payment screens come with the web pass):

1. Start the infra, all services, the gateway and `stripe listen` as above; open Mailpit (http://localhost:8025) to see the emails.
2. Create a lender and a renter and confirm both emails. Onboard the lender with Stripe's test data and wait for `GET /api/me/payouts` to say `READY` (run `npx nx run payments:republish-accounts` if Bookings started after the account became ready).
3. The lender publishes an item, the renter requests it, the lender accepts. The accept email shows the fee and the pay-by time.
4. The renter calls `POST /api/bookings/:id/payment`; the PaymentIntent id is the part of `clientSecret` before `_secret_`. Pay it from the CLI: `stripe payment_intents confirm <pi_…> --payment-method pm_card_visa` (or `pm_card_chargeDeclined` to see a failed attempt and its email). The booking turns `PAID`.
5. Cancel paid bookings both ways (the renter more than 24 h ahead: all but the fee back; the lender: everything) and check the refunds in the dashboard and the emails.
6. Settlement (ADR-0026): book with a start about an hour ahead so the pickup is open. The lender calls `GET /api/bookings/:id/handoff-token?phase=PICKUP` and the renter sends its `token` to `POST /api/bookings/:id/handoff`; then the other way round with `phase=RETURN`. After the 48 h claim window the booking completes and the lender's transfer and the deposit refund appear in the dashboard. To skip the wait, set the booking's `claim_until` and `handoff_due_at` in the past (`bookings` schema) and let the 10-minute sweeper run. Bookings needs `HANDOFF_PRIVATE_KEY` in `apps/bookings/.env` (`node tools/gen-handoff-key.mjs`).
7. Damage claim (ADR-0028): on another booking, after the return scan, the lender sends `POST /api/bookings/:id/claim` (`amountCents` up to the deposit, `description`). Then either the renter agrees (`POST /api/bookings/:id/claim/answer` with `answer: AGREE`), or they disagree and an admin decides in the admin area (`POST /api/admin/cases/:id/dispute` with `awardCents` and a note; ADR-0031). The dashboard shows one transfer of rent − lender's deposit fee + award, and a refund of deposit − award (none when the whole deposit was awarded).
8. Admin area (ADR-0031): make yourself an admin with `npx nx run identity:make-admin -- --email <you>` (undo with `remove-admin`) and sign in again (admin calls need a sign-in under 30 minutes old). Decide handoffs under review and disputes, reports, and suspensions under `/api/admin/*`.
9. ID check (ADR-0032): put a restricted test key (Identity permissions only) in `STRIPE_IDENTITY_SECRET_KEY` of `apps/identity/.env`, run `stripe listen --events identity.verification_session.verified,identity.verification_session.requires_input,identity.verification_session.canceled --forward-to localhost:3000/api/webhooks/stripe-identity` and put its `whsec_…` in `STRIPE_IDENTITY_WEBHOOK_SECRET`. `POST /api/me/id-verification` returns Stripe's test page; requesting an item with a deposit of €150 or more needs it.
10. Erase a lender whose connected account you first deleted in the dashboard, and note what the deletion worker logs: only Stripe's `resource_missing` counts as already gone (ADR-0019 follow-up).

Tests never read these `.env` files (`NODE_ENV=test`); they set their own environment.

Catalog, Bookings, Notifications and Payments learn names, emails, verifications and items from other services' events, and RabbitMQ only
delivers to queues that already exist. Once a service runs for the first time, with the others running too,
re-announce what came before it (safe to repeat):

```sh
npx nx run identity:republish-users   # names + verified emails (never email addresses)
npx nx run identity:republish-registered  # the same with email addresses, for Notifications
npx nx run catalog:republish-items    # every item not deleted, for Bookings
npx nx run payments:republish-accounts  # lenders who can be paid, for Bookings
```

After changing gateway endpoints, run `npx nx run gateway:openapi` and then `npx nx run web:api-client` to
regenerate the spec and the PWA's typed client.

**Shared libraries** (`libs/`):
`contracts` (event envelope, versioned event types, RPC contracts, shared input rules), `auth` (Ed25519 access
tokens, JWT guards), `messaging` (RabbitMQ bus with retry queues and DLQ), `outbox` (transactional outbox,
relay, idempotent consumers on TypeORM), `service-kit` (a service's config, database, events, RPC errors, startup and test
harness) and `testing` (Testcontainers helpers).
