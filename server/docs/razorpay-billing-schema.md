# Razorpay Billing Database Schema & Migration Design (Phase 1)

## Overview

Phase 1 introduces the additive PostgreSQL schema required to support Razorpay Orders/Checkout billing, transaction and multi-attempt tracking, idempotent webhook ingestion, and subscription lifecycle tracking (`PAST_DUE`, grace periods, cancellations, renewals, and expiry) while preserving all existing multi-tenant `Organization`, `Plan`, `PlanLimit`, `Subscription`, and `UsageRecord` data.

**Migration Name:** `20261209120500_razorpay_billing_schema`  
**Schema File:** `server/prisma/schema.prisma`

---

## 1. Monetary Amount Representation

- All monetary amounts use `Int` columns named **`amountPaise`** paired with `currency String @default("INR") @db.VarChar(3)`.
- Floating-point (`Float`, `DOUBLE PRECISION`) is strictly avoided to eliminate rounding errors.
- Amounts are stored in the **smallest currency subunit** (for `INR`: 1 INR = `100` paise; e.g. ₹999.00 = `99900`).
- Free or manually assigned foundation plans safely default to `amountPaise = 0` and `currency = 'INR'`.

---

## 2. Changes to Existing Models

### `Plan`
Added fields:
- `amountPaise Int @default(0)`: Server-authoritative plan price in paise.
- `currency String @default("INR") @db.VarChar(3)`: ISO-4217 currency code.
- Relation: `paymentTransactions PaymentTransaction[]`.
- Index: `@@index([isActive, isDefault])` (alongside existing `@@index([isActive])`).

**Default Plan Uniqueness Strategy:**
- A standard `@@unique([isDefault])` constraint cannot be used in SQL because multiple plans must be allowed to have `isDefault = false`.
- To avoid Prisma shadow-DB drift and failures on legacy rows, `schema.prisma` keeps `@@index([isActive, isDefault])` and requires `SubscriptionsService` (Phase 2/3) to enforce single-default uniqueness transactionally (`tx.plan.updateMany({ where: { isDefault: true }, data: { isDefault: false } })`). An optional partial unique PostgreSQL index (`WHERE "isDefault" = true`) can be added once data hygiene is verified.

### `Subscription`
Preserves `SubscriptionStatus` (`TRIALING`, `ACTIVE`, `PAST_DUE`, `CANCELED`, `EXPIRED`, `PAUSED`), `canceledAt`, `startDate`, `endDate`, `currentPeriodStart`, and `currentPeriodEnd`.

Added lifecycle tracking fields:
- `cancelAtPeriodEnd Boolean @default(false)`: Defers cancellation until `currentPeriodEnd` while retaining access for the paid period.
- `cancellationReason String? @db.Text`: Safe cancellation reason metadata (pairs with existing `canceledAt`).
- `pastDueAt DateTime?`: Timestamp when an unrenewed subscription entered `PAST_DUE`.
- `gracePeriodEndsAt DateTime?`: Deadline after which `PAST_DUE` transitions to `EXPIRED`.
- `lastRenewedAt DateTime?`: Timestamp of most recent successful renewal capture.
- `renewalCount Int @default(0)`: Count of completed renewals on this subscription chain.
- `expiredAt DateTime?`: Explicit expiry timestamp (distinct from voluntary `canceledAt`).
- Relation: `paymentTransactions PaymentTransaction[]`.
- Indexes: `@@index([status, currentPeriodEnd])` and `@@index([status, gracePeriodEndsAt])` for scheduled lifecycle sweeps.

---

## 3. New Models & Relations

### `PaymentTransaction`
Authoritative per-order payment ledger linking checkout orders to `Organization`, `Plan`, and `Subscription`:
- **Relations & Foreign Keys:**
  - `organizationId -> Organization.id` (`onDelete: Restrict`) — preserves tenant isolation and prevents hard-deleting organizations with financial ledger history.
  - `planId -> Plan.id` (`onDelete: Restrict`) — prevents deleting plans referenced by historical transactions.
  - `subscriptionId? -> Subscription.id` (`onDelete: SetNull`) — links to the activated or renewed subscription without breaking ledger integrity.
  - `initiatedByUserId? -> User.id` (`onDelete: SetNull`) — records the initiating org operator cleanly.
- **Provider & Status Fields:**
  - `provider` (`PaymentProvider`: `RAZORPAY`), `purpose` (`PaymentPurpose`: `INITIAL_PURCHASE | RENEWAL | PLAN_UPGRADE`), `status` (`PaymentTransactionStatus`: `CREATED | ATTEMPTED | AUTHORIZED | CAPTURED | FAILED | REFUNDED | EXPIRED`).
  - `receipt` (`@unique`), `razorpayOrderId` (`@unique`), `razorpayPaymentId` (`@unique` once captured).
  - `amountPaise`, `currency`, `periodDays`, safe `failureCode` / `failureReason`, `capturedAt`, `expiresAt`.
- **PCI / PII Compliance:** Never stores card numbers, CVV, expiry, bank account numbers, or UPI PINs/VPAs.

### `PaymentAttempt` (Why It Is Required)
Under Razorpay Orders API + Checkout, a single `razorpayOrderId` remains open when a payment fails (e.g., declined card or cancelled UPI intent) and can receive **multiple retry attempts** (`pay_...`), each with its own unique `razorpay_payment_id` and failure reason before one attempt succeeds.
- Storing only one `razorpayPaymentId` on `PaymentTransaction` would overwrite prior failed attempts and create race ambiguity between concurrent `payment.failed` and `payment.captured` webhooks on the same order.
- `PaymentAttempt` keys each provider attempt uniquely via `razorpayPaymentId @unique`, cascades on `PaymentTransaction` (`onDelete: Cascade`), restricts `Organization` deletion (`onDelete: Restrict`), and records `PaymentAttemptStatus`, `method` category (`card`, `upi`, `netbanking`), amount/currency, failure diagnostics (`failureCode`, `failureReason`, `failureSource`, `failureStep`), and attempt timestamps.

### `PaymentWebhookEvent`
Durable pre-processing event store for Razorpay webhooks:
- Unique constraint `@@unique([provider, externalEventId])` (enforcing idempotency against `X-Razorpay-Event-Id` replays and concurrent deliveries).
- Stores `eventType`, optional `razorpayOrderId` / `razorpayPaymentId` correlation IDs, `signatureVerified`, SHA-256 `payloadHash`, `sanitizedPayload` (PII-stripped JSON for safe debugging/replay without storing contact emails/phones/VPAs/card details), `status` (`WebhookProcessingStatus`: `RECEIVED | PROCESSING | PROCESSED | IGNORED | FAILED`), `processingAttempts`, `lastError`, `receivedAt`, and `processedAt`.
- Persisting the event row (`RECEIVED`) before asynchronous or transactional execution prevents silent webhook loss on worker failure.

---

## 4. Remaining Application-Level Responsibilities (Next Phases)

Database unique constraints prevent duplicate orders, duplicate provider payment IDs, and duplicate webhook `externalEventId` rows, **but database constraints alone cannot solve subscription concurrency**. Later phases MUST implement:

1. **Per-Organization Locking:** Acquire `SELECT id FROM "Organization" WHERE id = $1::uuid FOR UPDATE` inside Prisma `$transaction` during subscription assignment, checkout activation (`/verify-payment`), webhook capture processing, and renewal sweeps so two concurrent activations cannot create overlapping `ACTIVE` subscriptions.
2. **Authoritative Pricing & Cross-Checks:** Read `Plan.amountPaise` and `Plan.currency` server-side when creating Razorpay orders; verify `order_id`, `amount`, `currency`, and `status === 'captured'` against Razorpay API before activation.
3. **Fix Existing `SubscriptionsService` Gaps:**
   - Update `assignSubscription` so prior `PAST_DUE` (and `PAUSED`) subscriptions are canceled alongside `ACTIVE`/`TRIALING`.
   - Update `createPlan` to unset existing `isDefault = true` rows transactionally when creating a new default plan.
   - Align `UsageService.getCurrentPeriodWindow` policy for `PAST_DUE` grace-period entitlements.
4. **Raw-Body Capture & Webhook Sanitization:** Enable `rawBody: true` in `server/src/main.ts` (`HMAC-SHA256` with `crypto.timingSafeEqual`) and strip sensitive fields before persisting `PaymentWebhookEvent.sanitizedPayload`.

---

## 5. Explicitly Deferred Work (Out of Scope for Phase 1)

- Razorpay SDK/HTTP client and environment configuration (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`).
- Checkout order creation, payment verification, cancellation, and transaction history APIs.
- Raw-body webhook HTTP controller and signature verification.
- Payment activation, renewal extension, and refund handling.
- BullMQ billing sweep / stale order reconciliation workers.
- Frontend Checkout integration and Plan pricing UI.
- Production database migration or deployment.
