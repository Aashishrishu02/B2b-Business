# Google Business Profile Integration & Test Report

**Project**: `~/Desktop/B2B` (`server/` + `frontend/`)  
**Date**: 2026-12-05  
**Scope**: Google OAuth 2.0, Account Management API, Business Information API, GBP v4 Reviews/Media/Local Posts, Business Profile Performance API, Notifications API, PostgreSQL Persistence, BullMQ Sync Queue, and Frontend Integration.

---

## 1. Executive Summary & Blocker Status

The complete code-level, database, background job, API, and frontend integration for Google Business Profile (GBP) is implemented and verified via automated unit tests, e2e HTTP tests, TypeScript/lint builds, and live multi-tenant isolation tests against PostgreSQL (`reviewflow_db`) and Redis (`localhost:6379`).

Live Google OAuth consent and live Google API data retrieval (**TEST 1 – TEST 11**) are currently **BLOCKED** due to incomplete Google Cloud OAuth configuration in `server/.env`:

1. `GOOGLE_CLIENT_ID` (`len=21`) does not match Google's `*.apps.googleusercontent.com` OAuth 2.0 Web Client format.
2. `GOOGLE_CLIENT_SECRET` (`len=25`) does not match Google's `GOCSPX-*` OAuth client secret format.
3. `GOOGLE_REDIRECT_URI` is currently set to `http://localhost:5000/api/auth/google/callback`, whereas the backend listens on port `5001` with `/api/v1` global prefix (`http://localhost:5001/api/v1/google/callback`).
4. `GOOGLE_TOKEN_ENCRYPTION_KEY` is not yet configured in `server/.env` (tokens currently encrypt via an HKDF-SHA256 key derived from `JWT_ACCESS_SECRET` with a startup warning).
5. Interactive Google user consent (`https://www.googleapis.com/auth/business.manage`) and Google Business Profile API quota approval (`> 0` quota in Google Cloud) have not yet been completed with a live Google account.

---

## 2. Official Google APIs Investigated & Implemented

| Category | Official API & Version | Endpoint | Read / Write Support | Known Restrictions / Unavailable Fields |
| :--- | :--- | :--- | :--- | :--- |
| **OAuth 2.0** | Google Identity OAuth 2.0 (`googleapis` `OAuth2Client`) | `https://accounts.google.com/o/oauth2/v2/auth`, `https://oauth2.googleapis.com/token` | Token exchange, refresh, revoke | Requires `access_type=offline` + `prompt=consent`; reconnects may omit `refresh_token` (handled by preserving stored encrypted refresh token). |
| **Accounts** | My Business Account Management API `v1` | `GET https://mybusinessaccountmanagement.googleapis.com/v1/accounts` | Read (paginated) | `PERSONAL` and `ORGANIZATION` accounts cannot be created via API. Requires GBP API approval. |
| **Business Info** | My Business Business Information API `v1` | `GET https://mybusinessbusinessinformation.googleapis.com/v1/{parent=accounts/*}/locations` | Read (paginated with `readMask`), single `locations.get` | Requires explicit `readMask`. `storefrontAddress` is discarded for `CUSTOMER_LOCATION_ONLY` service-area businesses. |
| **Attributes** | My Business Business Information API `v1` | `GET https://mybusinessbusinessinformation.googleapis.com/v1/{name=locations/*/attributes}` | Read | Available attributes vary by category and country; some listings return empty or restricted attributes. |
| **Categories & Hours** | My Business Business Information API `v1` | Included in `locations` `readMask` (`categories`, `regularHours`, `specialHours`) | Read | Updating categories requires setting `primaryCategory` + `additionalCategories` together. |
| **Reviews & Replies** | Google My Business API `v4` (REST via OAuth2 client) | `GET .../v4/accounts/{accountId}/locations/{locationId}/reviews`, `PUT .../reviews/{reviewId}/reply` | Read (paginated) + Write (owner reply) | Reviews & replies remain on v4 REST; anonymous reviewers omit personal photo/profile details; reply publishing was **not** executed automatically during testing. |
| **Media** | Google My Business API `v4` (REST) | `GET .../v4/accounts/{accountId}/locations/{locationId}/media` | Read (paginated) | May return `403`/`404` on unverified or restricted listings; handled gracefully without failing location sync. |
| **Business Posts** | Google My Business API `v4` (REST) | `GET .../v4/accounts/{accountId}/locations/{locationId}/localPosts` | Read (paginated) | Chain locations (>10 locations) or certain categories may restrict Local Posts API access. |
| **Performance** | Business Profile Performance API `v1` | `GET https://businessprofileperformance.googleapis.com/v1/{location=locations/*}:fetchMultiDailyMetricsTimeSeries` | Read (daily series) | Daily aggregates only (no hourly data); most recent 2–3 days may be incomplete per Google SLA; deprecated legacy insights metrics are unavailable. |
| **Notifications** | My Business Notifications API `v1` | `GET https://mybusinessnotifications.googleapis.com/v1/{name=accounts/*/notificationSetting}` | Read (client method implemented) | Requires a Google Cloud Pub/Sub topic owned by the same GCP project with `mybusiness-api-pubsub@system.gserviceaccount.com` granted Publisher role. |

---

## 3. Database Changes & Migration Details

- **Migration**: `server/prisma/migrations/20261205081058_gbp_integration/migration.sql` (safe, additive only — zero `DROP` or `TRUNCATE` statements).
- **Applied to**: PostgreSQL database `reviewflow_db` at `localhost:5432`.
- **New Enums**: `SyncJobType`, `SyncJobStatus`, `PerformanceMetricType`.
- **New Models**:
  - `GoogleConnection` (AES-256-GCM encrypted OAuth tokens per `(organizationId, googleSubjectId)`, status, refresh timestamps).
  - `ReviewReply` (tracks reply publish attempts, status, Google timestamps, and error messages).
  - `BusinessMedia`, `BusinessPost`, `LocationPerformance`, `SyncJob`.
- **Additive Columns**:
  - `GoogleAccount`: `googleConnectionId`, `accountNumber`, `accountType`, `role`, `permissionLevel`, `verificationState`, `vettedState`, `metadata`, `lastSyncedAt`, `lastSyncError`.
  - `Location`: `storeCode`, `languageCode`, `description`, `phoneNumber`, `additionalPhones`, `websiteUri`, `additionalCategories`, `storefrontAddress`, `regularHours`, `specialHours`, `attributes`, `openInfo`, `metadata`, `serviceArea`, `latitude`, `longitude`, `averageRating`, `totalReviewCount`, `lastProfileSyncAt`, `lastSyncError`.
  - `Review`: `organizationId`, `googleReviewName`, `isAnonymous`, `publishedReplyUpdatedAt`.

---

## 4. Test Matrix (TEST 1 – TEST 12)

| Test ID | Description | Endpoint / Scope | Status | Observed Result & Notes |
| :--- | :--- | :--- | :--- | :--- |
| **TEST 1** | Connect Google account using OAuth | `GET /api/v1/google/connect` & `GET /api/v1/google/callback` | **BLOCKED** | Backend generated valid state & scope URL (`HTTP 200`), but live Google consent/exchange is blocked because `GOOGLE_CLIENT_ID` (`len=21`) and `GOOGLE_CLIENT_SECRET` (`len=25`) are not valid Google OAuth Web Client credentials and `GOOGLE_REDIRECT_URI` points to port `5000`. |
| **TEST 2** | Verify account retrieval | `POST /api/v1/google/connections/:id/sync-accounts` & `GET /api/v1/google/accounts` | **BLOCKED** | Blocked by TEST 1 (requires live Google OAuth token). Verified via unit test (`google.service.spec.ts`) with mocked Account Management API v1 payload. |
| **TEST 3** | Retrieve authorized locations | `POST /api/v1/google/locations/sync` & `GET /api/v1/google/locations` | **BLOCKED** | Blocked by TEST 1. Verified via unit test (pagination, upsert deduplication, preservation on failure). |
| **TEST 4** | Fetch profile details | `POST /api/v1/google/locations/:id/sync-profile` & `GET /api/v1/google/locations/:id` | **BLOCKED** | Blocked by TEST 1. |
| **TEST 5** | Fetch categories, address, hours & attributes | `BusinessInformation` `v1` (`readMask` + `getAttributes`) | **BLOCKED** | Blocked by TEST 1. |
| **TEST 6** | Fetch available media information | `GET .../v4/.../media` | **BLOCKED** | Blocked by TEST 1. |
| **TEST 7** | Fetch reviews | `POST /api/v1/google/locations/:id/reviews/sync` & `GET /api/v1/google/reviews` | **BLOCKED** | Blocked by TEST 1. Verified via unit test (answered vs unanswered detection, deduplication). |
| **TEST 8** | Fetch performance metrics | `BusinessProfilePerformance` `v1` | **BLOCKED** | Blocked by TEST 1. |
| **TEST 9** | Save all supported data in PostgreSQL | `GoogleConnection`, `GoogleAccount`, `Location`, `Review`, `BusinessMedia`, `BusinessPost`, `LocationPerformance` | **PARTIAL / VERIFIED** | Additive migration applied cleanly to live PostgreSQL (`reviewflow_db`); live GBP row writes blocked by TEST 1; schema, constraints, and upsert logic verified via Prisma & unit tests. |
| **TEST 10** | Display actual retrieved data in frontend | `/dashboard`, `/locations`, `/reviews`, `/analytics` | **PARTIAL / VERIFIED** | Frontend built cleanly (`tsc -b && vite build`) and wired to `/api/v1/google/*`; live retrieved GBP display blocked by TEST 1; empty states & Connect Google Account CTA render when 0 connections exist. |
| **TEST 11** | Verify refresh token handling | `GoogleOAuthService.getAuthorizedClient` & `handleCallback` | **BLOCKED (LIVE)** | Live Google token refresh blocked by TEST 1; AES-256-GCM encryption/decryption and refresh-token preservation implemented and covered in `google.service.spec.ts`. |
| **TEST 12** | Verify organization isolation using two test organizations | `GET /api/v1/google/dashboard`, `/google/connect`, `/google/locations` | **PASS (LIVE)** | Executed live against `http://localhost:5001/api/v1` with two real PostgreSQL organizations: Org A owner received `HTTP 200` on Org A (`totalLocations: 0`, `totalReviews: 0`) and `HTTP 403 Forbidden` on all cross-tenant requests targeting Org B. |

---

## 5. Automated Verification Results

- **Backend**:
  - `npx prisma validate`: **PASS**
  - `npx prisma generate`: **PASS** (Prisma Client `7.10.1` generated to `./src/generated/prisma` in `134ms`)
  - `npm test` (Vitest): **PASS** — **9 test files, 28 tests passed (0 failed)**
  - `npm run test:e2e` (Vitest + Supertest): **PASS** — **1 test file, 7 tests passed (0 failed)**
  - `npm run lint` (`oxlint --type-aware src/ test/`): **PASS** — **0 warnings, 0 errors** across `143` files
  - `npm run build` (`nest build`): **PASS** (`exit 0`)
  - `GET http://localhost:5001/api/v1/health`: **PASS** (`HTTP 200`, `application: up`, `postgres: up (22ms)`, `redis: up (8ms)`)
- **Frontend**:
  - `npm run lint` (`eslint .`): **PASS** (`0` errors, `0` warnings)
  - `npm run build` (`tsc -b && vite build`): **PASS** (`2921` modules transformed, built in `200ms`)

---

## 6. Required Manual Configuration to Unblock Live GBP Testing

1. In **Google Cloud Console**:
   - Ensure the project has GBP API access approved (quota > 0).
   - Enable: `My Business Account Management API`, `My Business Business Information API`, `Business Profile Performance API`, `My Business Notifications API`, and `Google My Business API`.
   - Configure the OAuth Consent Screen with scope `https://www.googleapis.com/auth/business.manage` (and `https://www.googleapis.com/auth/userinfo.email`) and add your test Google account as a Test User if the app is in Testing mode.
   - Add Authorized Redirect URI: `http://localhost:5001/api/v1/google/callback` to the OAuth 2.0 Web Client.
2. In **`server/.env`**:
   - Set real `GOOGLE_CLIENT_ID` (`*.apps.googleusercontent.com`) and `GOOGLE_CLIENT_SECRET` (`GOCSPX-*`).
   - Update `GOOGLE_REDIRECT_URI=http://localhost:5001/api/v1/google/callback`.
   - Set `GOOGLE_TOKEN_ENCRYPTION_KEY` to a 32+ character random secret.
3. Restart the backend (`npm run start:dev` in `server/`), sign in at `http://localhost:3001/login`, open `/locations`, and click **Connect Google Business Profile** to run live **TEST 1 – TEST 11** against your Google Business Profile.
