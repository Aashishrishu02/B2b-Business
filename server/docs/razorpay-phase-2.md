# Razorpay Test Mode Backend Integration (Phase 2)

## Overview

Phase 2 implements the **Test Mode only** Razorpay backend payment pipeline on top of the Phase 1 database schema (`20261209120500_razorpay_billing_schema`):
- Centralized server-side Razorpay SDK integration (`razorpay@2.9.8`)
- Server-priced Checkout Order creation (`POST /api/v1/billing/checkout`)
- Two-stage Checkout payment signature & provider confirmation (`POST /api/v1/billing/verify-payment`)
- Raw-body HMAC-SHA256 Webhook ingestion and sanitized durable event persistence (`POST /api/v1/billing/webhooks/razorpay`)

> **Scope Boundary:** Subscription activation, renewal, cancellation, expiration, `PAST_DUE` recovery, BullMQ workers, refunds, and frontend Checkout UI remain explicitly deferred to Phase 3+.

---

## 1. Architecture & Service Responsibilities

- **`RazorpayClientService` (`server/src/billing/razorpay-client.service.ts`):**
  - Instantiates the official Razorpay Node SDK (`razorpay@2.9.8`) lazily from `ConfigService`.
  - Enforces `RAZORPAY_MODE === 'test'` and `RAZORPAY_KEY_ID.startsWith('rzp_test_')`. Rejects `'live'` mode and `rzp_live_*` prefixes.
  - Enforces a `15,000 ms` request timeout and maps provider errors to safe HTTP exceptions without leaking secrets.
  - Provides constant-time HMAC-SHA256 verification (`crypto.timingSafeEqual`) for both Checkout signatures (`orderId|paymentId`) and raw webhook bodies.
- **`BillingService` (`server/src/billing/billing.service.ts`):**
  - `getOrganizationBillingStatus(orgId)`: Preserves `GET /api/v1/organizations/:organizationId/billing/status` with `keyId` (public key ID only) and mode telemetry.
  - `createCheckoutOrder(...)`: Resolves plan pricing (`amountPaise`, `currency`) exclusively from Postgres, prevents uncontrolled duplicate orders via `Idempotency-Key` / open unattempted orders, calls `razorpayClient.createOrder(...)` outside DB transactions, persists `PaymentTransaction(CREATED)`, and logs `AuditLog`.
  - `verifyPayment(...)`: Enforces tenant ownership, short-circuits idempotently when already `CAPTURED`/`AUTHORIZED` for the same payment ID, checks HMAC-SHA256 synchronously, confirms payment `order_id`, `amount`, `currency`, and `status` via Razorpay `payments.fetch()`, and records `PaymentTransaction` + `PaymentAttempt` inside a row-locked DB transaction (`FOR UPDATE`). Does **not** activate subscriptions.
  - `ingestRazorpayWebhook(...)`: Verifies `X-Razorpay-Signature` over exact raw request bytes (`req.rawBody`), validates `X-Razorpay-Event-Id` and JSON structure, hashes the raw payload (`SHA-256`), strips sensitive fields, and stores `PaymentWebhookEvent` with `status = RECEIVED`.
- **`BillingController` & `OrganizationBillingController` (`server/src/billing/billing.controller.ts`):**
  - Tenant routes enforce `JwtAuthGuard`, `OrganizationMemberGuard`, `OrganizationRolesGuard` (`OWNER`, `ADMIN`), `ValidationPipe({ forbidNonWhitelisted: true })`, and `ThrottlerGuard`.
  - Webhook route uses `@Public()`, `@SkipResponseEnvelope()`, `@Throttle({ default: { ttl: 60_000, limit: 120 } })`, leaving method-level tenant guards off the webhook endpoint.

---

## 2. Environment Variables & Test Mode Setup

| Variable | Required | Description |
|---|---|---|
| `RAZORPAY_MODE` | Yes (default `test`) | Strictly validated to `'test'`. Any other value is rejected at boot and runtime. |
| `RAZORPAY_KEY_ID` | For Checkout/Verify | Razorpay Test Mode Key ID (`rzp_test_*`). Returned as a public checkout parameter to authorized org admins. |
| `RAZORPAY_KEY_SECRET` | For Checkout/Verify | Backend-only Razorpay Test Mode Key Secret. Never logged or sent in HTTP responses. |
| `RAZORPAY_WEBHOOK_SECRET` | For Webhooks | Backend-only Razorpay webhook signing secret. Never logged or exposed. |

### Local Test Mode Setup

1. Copy placeholders from `server/.env.example` into your local `server/.env`:
   - `RAZORPAY_MODE=test`
   - Set Test Mode keys generated in your Razorpay Dashboard (**Test Mode** toggle ON).
2. Never put `rzp_live_*` keys or live webhook secrets in `.env`.
3. Never store Razorpay credentials in `PlatformConfig` or any database table.

---

## 3. API Contracts

### A. `POST /api/v1/billing/checkout`
- **Auth:** Bearer token + `x-organization-id` header (`OWNER` or `ADMIN`).
- **Optional Header:** `Idempotency-Key` (fallback if not provided in body).
- **Throttle:** `15 req / 60s`.
- **Request Body (`CreateCheckoutDto`):**
  ```json
  {
    "planId": "uuid",
    "purpose": "INITIAL_PURCHASE",
    "idempotencyKey": "optional-client-key"
  }
  ```
  *Extra fields such as `amountPaise`, `currency`, or `organizationId` are rejected (`400 Bad Request`).*
- **Response (`201 Created`, wrapped in `ResponseTransformInterceptor`):**
  ```json
  {
    "success": true,
    "data": {
      "transactionId": "uuid",
      "razorpayOrderId": "order_...",
      "amountPaise": 99900,
      "currency": "INR",
      "keyId": "rzp_test_...",
      "receipt": "rcpt_...",
      "purpose": "INITIAL_PURCHASE",
      "status": "CREATED",
      "deduplicated": false
    }
  }
  ```

### B. `POST /api/v1/billing/verify-payment`
- **Auth:** Bearer token + `x-organization-id` header (`OWNER` or `ADMIN`).
- **Throttle:** `20 req / 60s`.
- **Request Body (`VerifyPaymentDto`):**
  ```json
  {
    "razorpayOrderId": "order_...",
    "razorpayPaymentId": "pay_...",
    "razorpaySignature": "<64-char-hex-hmac-sha256>"
  }
  ```
- **Response (`200 OK`, wrapped):**
  ```json
  {
    "success": true,
    "data": {
      "verified": true,
      "deduplicated": false,
      "transactionId": "uuid",
      "razorpayOrderId": "order_...",
      "razorpayPaymentId": "pay_...",
      "status": "CAPTURED",
      "amountPaise": 99900,
      "currency": "INR",
      "capturedAt": "2026-12-09T10:00:00.000Z"
    }
  }
  ```

### C. `POST /api/v1/billing/webhooks/razorpay`
- **Auth:** `@Public()` (server-to-server Razorpay webhook; no JWT/tenant headers).
- **Headers Required:** `X-Razorpay-Signature`, `X-Razorpay-Event-Id`, `Content-Type: application/json`.
- **Envelope:** `@SkipResponseEnvelope()`.
- **Responses:**
  - `200 OK`: `{ "received": true, "deduplicated": false, "eventId": "evt_...", "eventType": "order.paid", "status": "RECEIVED" }`
  - `200 OK` (duplicate `X-Razorpay-Event-Id`): `{ "received": true, "deduplicated": true, "eventId": "evt_...", "eventType": "order.paid" }`
  - `400 Bad Request`: missing raw body, malformed JSON, missing `X-Razorpay-Event-Id`, invalid structure
  - `401 Unauthorized`: missing or invalid `X-Razorpay-Signature`
  - `413 Payload Too Large`: body > `100 KiB`

---

## 4. Verification, Raw-Body Webhook & Idempotency Details

### Payment Verification Flow (Synchronous vs Provider API)
1. **Synchronous local checks:** Load `PaymentTransaction` by `razorpayOrderId` and confirm `transaction.organizationId === reqOrgId`; short-circuit idempotently if already `CAPTURED`/`AUTHORIZED` with the same `razorpayPaymentId`; verify `HMAC-SHA256(razorpayOrderId + "|" + razorpayPaymentId, RAZORPAY_KEY_SECRET)` via `crypto.timingSafeEqual`.
2. **Authoritative provider confirmation:** Call `razorpayClient.fetchPayment(razorpayPaymentId)` and assert `order_id === transaction.razorpayOrderId`, `amount === transaction.amountPaise`, `currency === transaction.currency`, and `status` (`captured` or `authorized`; `failed` records a failed `PaymentAttempt` and throws `400`).
3. **Transaction persistence:** Acquire `SELECT ... FROM "PaymentTransaction" WHERE id = $1::uuid FOR UPDATE`, re-check idempotency, update `PaymentTransaction`, and upsert `PaymentAttempt`.

### Webhook Raw-Body & Sanitized Storage
- `server/src/main.ts` passes `bodyParser: false` to `NestFactory.create(...)`, and `configureApp()` in `server/src/app-setup.ts` mounts route-scoped `express.raw({ type: '*/*', limit: '100kb' })` exclusively on `POST /api/v1/billing/webhooks/razorpay` while retaining `express.json()` and `express.urlencoded()` on all other routes. Exact wire bytes (`Buffer`) are verified with `X-Razorpay-Signature` **before** `JSON.parse()` runs, so malformed unsigned requests fail with `401` and oversized requests fail with `413`.
- `AllExceptionsFilter` and `RequestLoggingInterceptor` map Express `entity.parse.failed` (`400`) and `entity.too.large` (`413`) cleanly without exposing stack traces or raw bodies.
- **Fields retained in `PaymentWebhookEvent.sanitizedPayload`:** `event`, `created_at`, `contains`, `payment.{id, order_id, status, amount, currency, method, captured, error_code, error_description, error_source, error_step, error_reason, created_at}`, `order.{id, status, amount, amount_paid, currency, receipt, attempts, created_at}`, `refund.{id, payment_id, status, amount, currency, created_at}`, and whitelisted `notes.{organizationId, planId, purpose, receipt, transactionId}`.
- **Fields removed/redacted:** `email`, `contact`, `vpa`, `card`, `card_id`, `token_id`, `bank`, `wallet`, `acquirer_data`, `customer_id`, `ip`, and any unwhitelisted keys.
- **Duplicate & Retry Behavior:** Unique constraint `(provider, externalEventId)` rejects replays with `P2002`, mapped to `{ received: true, deduplicated: true }` (`200 OK`) so Razorpay stops retrying already-recorded events. Database failures propagate safely so Razorpay retries delivery later.

### Concurrent Checkout Intent & Phase 3 Orphan Reconciliation
- `createCheckoutOrder` uses a short two-transaction intent reservation (`tx1` acquires a per-organization advisory lock `pg_advisory_xact_lock`, checks `(organizationId, idempotencyKey)` or open `CREATED` checkout orders, inserts a `pending_<uuid>` placeholder, and commits before calling `razorpayClient.createOrder(...)`; `tx2` updates `razorpayOrderId` and records `AuditLog` using the same `tx` handle). No database lock/transaction is held open during external Razorpay API calls.
- Reusing an `Idempotency-Key` with a different `planId` or `purpose` returns `409 Conflict`. Parallel callers wait/poll cleanly so Razorpay `orders.create` executes at most once per checkout intent.
- If `razorpayClient.createOrder(...)` succeeds and `tx2` persistence fails, the local `pending_<uuid>` intent row remains with `transactionId`, `organizationId`, `receipt`, `planId`, and `amountPaise`, while Razorpay Order `notes` carries `transactionId` and `receipt`. Phase 3 reconciliation queries stale `pending_*` intents against Razorpay Orders API (`GET /v1/orders?receipt=...`) and webhook `notes.transactionId` / `notes.receipt` to attach `razorpayOrderId` or mark abandoned intents `EXPIRED`.

### `verifyPayment` Transition Guards
- Only `PaymentTransactionStatus.CAPTURED` short-circuits as idempotently settled (`captured: true`).
- `AUTHORIZED` returns `captured: false` and re-fetches Razorpay on subsequent calls so `AUTHORIZED -> CAPTURED` transitions succeed cleanly once funds are captured.
- `REFUNDED`, `FAILED`, `EXPIRED`, and `CREATED`/`ATTEMPTED` transactions past `expiresAt` are rejected with `409 Conflict`.
- `AuditService.record(..., tx)` executes inside `verifyPayment` and `createCheckoutOrder` `$transaction` blocks so business updates and audit records commit or roll back atomically.

---

## 5. Test Commands

All automated billing tests mock the Razorpay SDK boundary (`RAZORPAY_CLIENT_FACTORY`) and never hit live Razorpay APIs:

```bash
cd server
npm run build
npm run lint
npm run test -- src/billing/billing.service.spec.ts src/config/env.validation.spec.ts
npm run test:e2e -- test/razorpay-billing.e2e-spec.ts
```

---

## 6. Remaining Phase 3 Work

1. Subscription activation/renewal/upgrade transaction inside `SubscriptionsService` & BullMQ webhook consumer reading `PaymentWebhookEvent(RECEIVED)` rows.
2. Scheduled `PAST_DUE`, grace period, and `EXPIRED` sweeps + `SubscriptionsService.assignSubscription` (`PAST_DUE` cleanup) and `createPlan` (`isDefault` uniqueness) fixes.
3. Orphaned checkout order reconciliation & refund webhook handling.
4. Frontend `SubscriptionPage.tsx` Razorpay Checkout UI & `PlatformPlansPage.tsx` pricing inputs.
