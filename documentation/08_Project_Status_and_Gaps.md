# 08 — Project Status aur Gaps

**Basis:** Code inspection on 2026-12-05 (Prisma schema, server src routes, frontend pages, env validation). Tests/build/lint execute nahi kiye gaye.

Status labels: **Implemented** (backend + route verified) · **Partial** · **UI-only** (frontend page hai, backend nahi) · **Missing** · **Proposed**

---

## 1. Verified existing features (code mein)

| Area | Feature | Evidence |
|---|---|---|
| Auth | Register, login, refresh, logout, logout-all | `auth.controller.ts` |
| Auth | Password reset, email verification endpoints | `auth.controller.ts` |
| Tenancy | Organization create/list/get/update | `organizations.controller.ts` |
| Tenancy | Membership list/invite/update/remove, invitations accept | `memberships.controller.ts` |
| Security | Tenant guard (membership + org ACTIVE check) | `organization-member.guard.ts` |
| Security | Role guard | `organization-roles.guard.ts` |
| Security | Refresh token rotation (family, revoke) | `RefreshSession` model + auth service |
| Security | Env validation (JWT secret length, distinct) | `env.validation.ts` |
| Usage | Usage metrics per org | `usage.controller.ts` |
| Plans | Plan list, org subscription get | `subscriptions.controller.ts` |
| Billing | Billing status (gateway null) | `billing.controller.ts` |
| Platform | Org list, status, plans, subscription assign, configs, audit logs | `platform-admin.controller.ts` |
| Audit | Org audit logs | `audit.controller.ts` |
| Users | Profile get/update, change password | `users.controller.ts` |
| Health | Postgres + Redis check | `health.controller.ts` |
| Docs | Swagger setup | `main.ts` |
| Crypto | Encryption utility + spec | `crypto.util.ts` |
| DB | Full schema + migration `saas_foundation` | `schema.prisma` |
| Frontend | Login, register, forgot password pages | `pages/auth/*` |
| Frontend | Route guards (tenant + platform) | `RouteGuards.tsx` |
| Frontend | Dashboard, Team, Subscription, Settings pages wired to API (verify each) | `pages/tenant/*` |

## 2. Partially implemented

| Feature | What exists | What is missing |
|---|---|---|
| Google account connection | Schema, env config, encryption util, disabled UI button | OAuth start/callback, token refresh, disconnect |
| Billing | Plan/Subscription/Usage, gateway status stub | Payment gateway, webhooks, PAST_DUE handling |
| Usage limits | PlanLimit + UsageRecord tables | Enforcement guard |
| Queue | Redis + BullMQ connection, default job options | Queues, workers, processors |
| Token encryption | `crypto.util.ts` | Wiring into Google flow |
| Notifications | Model, service, provider interface | Real provider (email/in-app) — verify |
| Outbox | Model | Worker |
| Frontend Locations/Reviews/AI/Analytics | Layout, filters, empty states | Real data from backend |

## 3. UI-only (frontend mein hai, backend nahi)

| Page | Status | Evidence |
|---|---|---|
| `LocationsPage.tsx` | UI-only — "Awaiting GBP Locations API" | Connect button disabled |
| `ReviewsPage.tsx` | UI-only — "Awaiting Backend Reviews API"; reply publish disabled | Filters state only |
| `AiAssistantPage.tsx` | UI-only | Copy references "Gemini-generated drafts" but no backend |
| `AnalyticsPage.tsx` | UI-only — rating charts "require synced reviews" | No analytics endpoint |
| `DashboardPage.tsx` | Verify data source | Not deeply inspected in this session |
| Platform dashboard analytics | Verify | No platform analytics endpoint found |

**Important:** Ye pages "feature complete" nahi hain. Inka UI exist karta hai, business logic nahi.

## 4. Missing features

| Requirement | Status |
|---|---|
| Google OAuth 2.0 connect/disconnect | Missing |
| Account & location retrieval/import | Missing |
| Business profile read/update | Missing |
| Reviews ingestion, reply publish | Missing |
| Gemini AI draft, sentiment, classification, escalation | Missing |
| Posts / content management | Missing |
| Google performance analytics | Missing |
| Internal analytics (avg rating, trends) | Missing |
| Payment gateway | Missing |
| Platform user management | Missing |
| Sync monitoring | Missing |
| Organization AI settings | Missing |
| BullMQ workers | Missing |

## 5. Google API access/configuration blockers

| # | Blocker | Owner | Status |
|---|---|---|---|
| B1 | Business Profile API access approval | User/Google | Unknown — verify |
| B2 | Google Cloud project + APIs enabled | User | Unknown |
| B3 | OAuth consent screen configured | User | Unknown |
| B4 | OAuth Client ID/Secret in `.env` | User | Unknown (env not inspected, by rule) |
| B5 | Redirect URI registered | User | Unknown |
| B6 | Official docs verification | Team | Blocked (network allowlist) |
| B7 | Gemini API key | User | Unknown |

## 6. Risks observed

1. `Review` ka direct `organizationId` nahi — tenant leak risk agar query helper nahi.
2. `OutboxEvent` ka `organizationId` nahi.
3. `starRating` DB-level validated nahi.
4. `googleapis` aur `@google/genai` installed lekin unused — dependency bloat.
5. Frontend pages ka "Coming soon" wording ko product claim na samjhein.
6. Test pass status unknown.

## 7. Verified vs assumed

| Statement | Type |
|---|---|
| Routes/models/guards exist | Verified (code) |
| Google/Gemini not called | Verified (grep) |
| Tests pass | Unknown — not executed |
| Migration applied to DB | Unknown — DB not checked |
| Google API details | Unverified (docs blocked) |

## 8. Next step recommendation
**Phase 1 (Google OAuth + access verification)** — kyunki baaki sab (sync, reviews, AI, analytics) ispar depend karte hain. Pehle user Google Cloud/API access status confirm kare.
