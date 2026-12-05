# 05 — Development Roadmap

Roadmap project ke **actual status** par based hai (doc 08 dekhein). Har phase mein Objective, Features, Backend, Frontend, DB, Integrations, Testing, Dependencies, Deliverables, Completion criteria.

**Priority rule:** Pehle Google access verify, phir Google data pipeline, phir AI, phir billing/analytics.

---

## Phase 0 — Foundation hardening (current state ko stable karna)
- **Objective:** Jo bana hai use verify aur stable karna.
- **Features:** Test suite run karna, lint, env validation check, Swagger check.
- **Backend:** `vitest run`, `oxlint` run karke baseline record. Health check verify.
- **Frontend:** `npm run build` (tsc -b + vite build) pass karna.
- **DB:** `prisma migrate status` (read-only). Koi change nahi.
- **Integrations:** Redis aur PostgreSQL local up.
- **Testing:** Existing specs ka result document karna (abhi unknown).
- **Dependencies:** Local Postgres + Redis, `.env` (user ke paas).
- **Deliverables:** Baseline test/lint/build report.
- **Completion:** Sab commands ka actual output record ho.

## Phase 1 — Google access verification aur OAuth (CRITICAL PATH)
- **Objective:** Google Cloud + API access approval confirm karna; OAuth connect working karna.
- **Features:** Google OAuth start/callback, state verification, token encryption use, GoogleAccount create.
- **Backend:** `GET /organizations/:id/google/oauth-url`, `GET /google/oauth/callback`, `DELETE /organizations/:id/google-accounts/:accountId` (disconnect). Token refresh helper.
- **Frontend:** `LocationsPage.tsx` mein "Connect" button enable; callback success/error state.
- **DB:** No change (GoogleAccount ready).
- **Integrations:** Google OAuth 2.0, Account Management API (accounts list).
- **Testing:** Unit (state, encryption), manual OAuth test (doc 06 Test 4–6).
- **Dependencies:** Phase 0; Google API access approval; OAuth consent screen.
- **Deliverables:** Working connect/disconnect for test account.
- **Completion:** Test account connected; `GoogleAccount` row encrypted tokens ke saath bana; disconnect ke baad status DISCONNECTED.

## Phase 2 — Location import aur profile read
- **Objective:** Connected account ke locations DB mein laana.
- **Features:** Account list, location list, upsert Location, profile read (name, address, category, hours, phone, website).
- **Backend:** `POST /organizations/:id/google-accounts/:accountId/sync-locations`, `GET /organizations/:id/locations`, `GET /organizations/:id/locations/:locationId`. Sync job (BullMQ) — first queue register.
- **Frontend:** Locations list, sync button, sync status badge.
- **DB:** Probably no change; SyncRun model (proposed) optional.
- **Integrations:** Business Information API (read), Account Management API.
- **Testing:** Doc 06 Test 6–8, 11, 12.
- **Dependencies:** Phase 1.
- **Deliverables:** Location list matches Google profile.
- **Completion:** Test location ke fields DB se Google profile se match hon (doc 06 Test 12).

## Phase 3 — Reviews sync aur central review list
- **Objective:** Sab locations ke reviews central list mein.
- **Features:** Review fetch (paginated), dedup, checkpoint, rating filter, location filter, unanswered filter.
- **Backend:** Review sync worker; `GET /organizations/:id/reviews?rating=&locationId=&status=`; `GET /reviews/:reviewId`.
- **Frontend:** `ReviewsPage.tsx` real data; detail panel.
- **DB:** Review denormalized `organizationId` (decision) — doc 04 risk 1.
- **Integrations:** Reviews API (v4).
- **Testing:** Doc 06 Test 9; dedup test (re-run ke baad same count).
- **Dependencies:** Phase 2.
- **Completion:** Re-sync karne par duplicate zero; checkpoint resume test pass.

## Phase 4 — Reply publish (manual, human-in-the-loop)
- **Objective:** Manual reply write-back safely.
- **Features:** Reply draft edit, publish, error handling, outbox.
- **Backend:** `POST /reviews/:id/reply`; OutboxEvent worker; `ReviewAudit` log.
- **Frontend:** Reply editor, publish button, status.
- **DB:** No change.
- **Integrations:** Reviews API updateReply (verify write scope).
- **Testing:** Sandbox location par test reply; failure → FAILED + lastPublishError.
- **Dependencies:** Phase 3.
- **Completion:** Reply Google par dikhe; audit row bana.

## Phase 5 — Gemini AI assistant (hybrid workflow)
- **Objective:** AI draft + policy-based approval.
- **Features:** Sentiment, classification, draft generation, escalation keywords, auto-pilot (4–5⭐ only, policy pass), approval queue.
- **Backend:** AI worker (BullMQ); `GEMINI_API_KEY` usage; `AI_RESPONSES_GENERATED` usage increment; org AI settings API (new).
- **Frontend:** `AiAssistantPage.tsx` real drafts, approve/reject.
- **DB:** Org AI settings model (proposed).
- **Integrations:** Gemini API via `@google/genai`.
- **Testing:** Golden-set prompts (5 sample reviews), policy unit tests (negative reviews auto-publish nahi hone chahiye).
- **Dependencies:** Phase 3, 4.
- **Completion:** 1–3⭐ reviews kabhi auto-publish nahi; sensitive reviews ESCALATED.

## Phase 6 — Team management aur permissions verification
- **Objective:** Role matrix (doc 04/01) enforce test karna.
- **Features:** Invite, role change, suspend; permission-based UI.
- **Backend:** Existing membership APIs + new endpoints guard par test.
- **Frontend:** `TeamPage.tsx` (verify live data).
- **Testing:** Role matrix e2e (OWNER/ADMIN/MANAGER/STAFF/VIEWER) — doc 06.
- **Completion:** Har role ka expected vs actual matrix pass.

## Phase 7 — Analytics aur reporting
- **Objective:** Internal metrics (avg rating, unanswered, trends) + Google performance metrics.
- **Backend:** Aggregation queries; Performance API sync (verify first).
- **Frontend:** `AnalyticsPage.tsx`, `DashboardPage.tsx` real data.
- **DB:** Performance snapshot table (proposed).
- **Completion:** Internal metrics ka SQL cross-check match.

## Phase 8 — Billing aur subscription lifecycle
- **Objective:** Payment gateway integration aur limits enforcement.
- **Features:** Checkout, webhook, status sync (PAST_DUE, CANCELED), usage limit enforcement (location/AI).
- **Backend:** Gateway adapter, webhook controller, limit guard.
- **DB:** Provider IDs on Subscription (proposed).
- **Testing:** Gateway sandbox; limit exceed → 403 test.
- **Dependencies:** Gateway choice (decision pending).

## Phase 9 — Content (posts) aur bulk operations
- **Dependencies:** Local Posts API availability verify (doc 03). Agar available nahi, ye phase "not feasible via official API" mark karein.

## Phase 10 — Platform admin monitoring, White-label, Production hardening
- Sync monitoring dashboard (SyncRun), API integration health, error alerts, deployment, rate limiting for Google quotas.

---

## Summary table

| Phase | Priority | Depends on | Blocker |
|---|---|---|---|
| 0 Foundation check | P0 | — | Local env |
| 1 OAuth | P0 | 0 | Google API access approval |
| 2 Locations | P0 | 1 | — |
| 3 Reviews | P1 | 2 | — |
| 4 Reply publish | P1 | 3 | Write scope verification |
| 5 AI | P1 | 3,4 | Gemini key |
| 6 Team | P2 | — (parallel) | — |
| 7 Analytics | P2 | 3 | Performance API verify |
| 8 Billing | P2 | — | Gateway decision |
| 9 Posts | P3 | verify | API availability |
| 10 Monitoring/prod | P3 | all | — |
