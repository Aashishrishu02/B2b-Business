# 06 — Testing Plan aur Test Cases

**Important:** Is document mein koi test PASS claim nahi hai. Actual execution results sirf wahi valid hain jo user/tester run karke fill kare.

---

## 1. Existing automated tests (verified by file presence only)

| File | What it covers (by name) |
|---|---|
| `src/common/utils/crypto.util.spec.ts` | Encryption utility |
| `src/audit/audit.service.spec.ts` | Audit service |
| `src/health/health.service.spec.ts` | PostgreSQL + Redis health; secret leak check |
| `src/config/env.validation.spec.ts` | Env validation |
| `src/auth/auth.service.spec.ts` | Auth service |
| `src/organizations/organizations.service.spec.ts` | Org service |
| `src/common/guards/tenant-isolation.guards.spec.ts` | Tenant guard |
| `src/app.controller.spec.ts` | App controller |

Run karne ka command: `cd server && npm test` (ye `vitest run` hai). **Result abhi unknown hai.**

---

## 2. Google Business Profile Practical Test Plan (Steps 1–12)

Har test mein: Purpose · Prerequisites · API endpoint · Expected request · Expected response fields · Expected result · Common errors · Verification.

**Note:** API endpoints aur response fields Google official docs se verify nahi hue (doc 03 dekhein). Pehle official reference confirm karein.

### Test 1 — Google Cloud project verify
- **Purpose:** Correct project aur billing/owner check.
- **Prerequisites:** Google account jo GBP owner hai.
- **Endpoint:** Console (no API).
- **Expected:** Project ID visible; OAuth consent screen configured.
- **Common errors:** Wrong project selected.
- **Verification:** Screenshot / project ID note.

### Test 2 — Business Profile API access approval verify
- **Purpose:** Quota > 0 confirm.
- **Prerequisites:** Access request submit kiya gaya.
- **Endpoint:** Console quotas page.
- **Expected:** Approved status; quota non-zero.
- **Common errors:** "Quota exceeded / 403 access not configured" = approval pending.
- **Verification:** Test 6 API call success.

### Test 3 — Enabled APIs verify
- **Purpose:** Required APIs ON.
- **Expected:** Business Profile APIs, Account Management, Business Information enabled.
- **Common errors:** API not enabled → 403 `SERVICE_DISABLED`.

### Test 4 — OAuth consent aur credentials
- **Purpose:** Client ID/secret + redirect URI.
- **Prerequisites:** Test user email consent screen mein add (testing mode).
- **Expected:** `GOOGLE_REDIRECT_URI` exactly match.
- **Common errors:** `redirect_uri_mismatch`.
- **Security:** Client secret kabhi docs ya chat mein paste na karein.

### Test 5 — Test Google account connect
- **Purpose:** OAuth consent flow; tokens encrypted store.
- **Prerequisites:** Phase 1 implemented (abhi NAHI). Abhi ye test BLOCKED hai.
- **Endpoint:** `GET /organizations/:id/google/oauth-url` (📝 planned).
- **Expected:** `GoogleAccount` row with encrypted tokens; `scopes` contains business.manage.
- **Common errors:** `access_denied`, `invalid_grant`.
- **Verification:** DB mein token plaintext nahi hona chahiye.

### Test 6 — Authorized accounts retrieve
- **Purpose:** Account list.
- **Endpoint:** Account Management API accounts.list (verify).
- **Expected response fields (verify):** `accounts[].name`, `accounts[].accountName`, `accounts[].type`.
- **Expected:** Count = Google UI mein accounts count.
- **Common errors:** 403 (approval), 401 (token expired → refresh).

### Test 7 — Authorized locations retrieve
- **Endpoint:** Business Information locations.list (verify readMask).
- **Expected fields (verify):** `name`, `title`, `storefrontAddress`, `primaryCategory`.
- **Expected:** Location count = Google UI count.

### Test 8 — All supported profile info fetch
- **Endpoint:** Business Information locations.get with readMask covering hours, phone, website, categories, attributes.
- **Expected:** Each field matches Google UI (see field matrix doc 03).
- **Verification:** Field-by-field comparison sheet.

### Test 9 — Reviews fetch
- **Endpoint:** `GET https://mybusiness.googleapis.com/v4/accounts/{account}/locations/{location}/reviews` (verify).
- **Expected fields (verify):** `reviews[].reviewId`, `starRating`, `comment`, `createTime`, `reviewReply`.
- **Expected:** Review count ≈ Google UI; pagination via `nextPageToken`.
- **Common errors:** Empty result if no reviews; 429 rate limit.

### Test 10 — Performance metrics fetch
- **Endpoint:** Business Profile Performance API daily metrics (verify).
- **Expected:** Time series for chosen metric and date range.
- **Common errors:** Date range invalid; metric enum wrong.

### Test 11 — Save into PostgreSQL
- **Purpose:** Data persistence and correct FK.
- **Expected:** `GoogleAccount`, `Location`, `Review` rows; `organizationId` correct; no duplicate on re-run.
- **Verification SQL (read-only):** `SELECT count(*) FROM "Review" WHERE "locationId" = '<id>';` — run twice; count unchanged.

### Test 12 — Compare app data vs original GBP
- **Purpose:** Accuracy.
- **Method:** Side-by-side table (see template section 4).
- **Expected:** Name, address, category, phone, hours, rating count match.

---

## 3. Tenant isolation test cases (recommended — not yet executed)

| ID | Scenario | Expected |
|---|---|---|
| TI-1 | User A org X ka data org Y ke URL se | 403/TenantAccessDenied |
| TI-2 | Header org ≠ param org | 400 Conflicting |
| TI-3 | Suspended membership | 403 |
| TI-4 | Review of org Y location via org X path | Not found / denied |
| TI-5 | Platform admin token on tenant route | Denied |

## 4. Testing-results template

| Test Case | Expected Result | Actual Result | Status | Remarks |
|---|---|---|---|---|
| T1 Cloud project verify | Project ID + consent configured | _to be filled_ | NOT RUN | |
| T2 API access approval | Approved, quota > 0 | _to be filled_ | NOT RUN | |
| T3 APIs enabled | 3 APIs enabled | _to be filled_ | NOT RUN | |
| T4 OAuth credentials | Redirect URI match | _to be filled_ | NOT RUN | |
| T5 Connect account | GoogleAccount row, encrypted tokens | _to be filled_ | BLOCKED (OAuth not implemented) | |
| T6 Accounts retrieve | Count = GBP UI | _to be filled_ | NOT RUN | |
| T7 Locations retrieve | Count = GBP UI | _to be filled_ | NOT RUN | |
| T8 Profile fields | All fields match | _to be filled_ | NOT RUN | |
| T9 Reviews fetch | Count ≈ GBP UI | _to be filled_ | NOT RUN | |
| T10 Performance metrics | Time series returned | _to be filled_ | NOT RUN | |
| T11 Save to PostgreSQL | Rows correct, no duplicates on re-run | _to be filled_ | NOT RUN | |
| T12 Compare app vs GBP | 100% of checked fields match | _to be filled_ | NOT RUN | |
| Existing unit tests | `npm test` all pass | _to be filled_ | NOT RUN | |
| Lint | `npm run lint` clean | _to be filled_ | NOT RUN | |
| Frontend build | `npm run build` success | _to be filled_ | NOT RUN | |

**Status values:** PASS / FAIL / BLOCKED / NOT RUN. Sirf execution ke baad PASS likhein.

## 5. Today's status
- Tests execute nahi kiye gaye (is session mein). Sab NOT RUN / BLOCKED.
