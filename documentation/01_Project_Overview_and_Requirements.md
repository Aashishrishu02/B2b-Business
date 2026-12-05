# 01 — Project Overview aur Requirements

**Project:** B2B – Google Business Profile Management SaaS Platform
**Document status:** Verified from code inspection (2026-12-05)
**Legend:** ✅ Implemented (code + route verified) · 🟡 Partial (UI/config only, backend incomplete) · ⏳ Pending · 📝 Proposed

---

## 1. Project kya hai?

Ye ek multi-tenant SaaS platform hai jahan alag-alag businesses (jaise Restaurant Group, Hotel Group, Retail Company) apna own workspace banati hain, apne Google Business Profile (GBP) accounts connect karti hain, aur apne locations ke reviews, replies, posts aur analytics ek hi jagah se manage karti hain.

## 2. Business requirements

| # | Requirement | Current status |
|---|---|---|
| R1 | Har business ka apna registration/login | ✅ Auth module (register, login, refresh, logout) |
| R2 | Har business ka independent workspace (Organization) | ✅ Organization + Membership models aur APIs |
| R3 | Multiple Google accounts connect karna | 🟡 `GoogleAccount` model hai; OAuth endpoint nahi |
| R4 | Ek account ke multiple locations import | 🟡 `Location` model hai; sync code nahi |
| R5 | Combined aur individual location management | ⏳ UI placeholder; data flow nahi |
| R6 | Reviews, replies, AI settings per tenant | 🟡 `Review` model + `Location.replyMode` hai; APIs nahi |
| R7 | Team members aur roles | ✅ Membership APIs (invite, role change, remove) |
| R8 | Subscription aur billing per tenant | 🟡 Plan/Subscription/Usage APIs hain; payment gateway nahi |
| R9 | Ek tenant doosre tenant ka data na dekhe | ✅ `OrganizationMemberGuard` + tenant scoped queries (detail: doc 04) |

## 3. Tech stack (verified from `package.json`)

| Layer | Technology | Version (package.json) |
|---|---|---|
| Backend framework | NestJS | `@nestjs/core` ^12.0.1 |
| ORM | Prisma (client generated to `src/generated/prisma`) | 7.10.1 |
| Database | PostgreSQL | adapter `@prisma/adapter-pg` 7.10.1 |
| Queue | BullMQ + ioredis (Redis) | bullmq ^6.7.12, ioredis ^6.1.1 |
| Google | `googleapis` package installed | ^191.0.0 (code mein use nahi hua — see doc 03) |
| AI | `@google/genai` (Gemini SDK) installed | ^3.7.0 (code mein use nahi hua — see doc 03) |
| Auth | `@nestjs/jwt` | ^12.0.5 |
| API docs | `@nestjs/swagger` | ^12.1.3 |
| Observability | `@nestjs/observe` | ^0.3.0 |
| Tests | Vitest | ^4.1.2 |
| Frontend | React 19, Vite 8, TypeScript, Tailwind 4, react-router-dom 7, recharts | `frontend/package.json` |

**Note:** `googleapis` aur `@google/genai` dono dependencies installed hain lekin source code mein inka koi import nahi mila (grep verified). Ye abhi "installed but unused" hain.

## 4. Module-wise feature status

### A. Authentication aur Organization Management

| Feature | Status | Evidence |
|---|---|---|
| Register / Login / Refresh / Logout | ✅ | `auth.controller.ts`: `POST /auth/register`, `/login`, `/refresh`, `/logout`, `/logout-all` |
| Password reset (request/confirm) | ✅ (code present) | `POST /auth/password-reset/request`, `/confirm` |
| Email verification (request/confirm) | ✅ (code present) | `POST /auth/email-verification/request`, `/confirm` |
| JWT access + refresh token | ✅ | `JwtAuthGuard`, `RefreshSession` model (token hash, family rotation) |
| Organization create/list/get/update | ✅ | `organizations.controller.ts` |
| Membership invite/list/update/remove | ✅ | `memberships.controller.ts` |
| Invitation list/accept | ✅ | `GET /memberships/invitations`, `POST /memberships/:id/accept` |
| Tenant isolation guard | ✅ | `organization-member.guard.ts` |
| Role guard (OWNER/ADMIN/…) | ✅ | `organization-roles.guard.ts`, `@OrgRoles` decorator |
| Platform Super Admin login/refresh/logout | ✅ | `platform-admin.controller.ts` `/platform/auth/*` |

### B. Google Business Profile Integration

| Feature | Status | Evidence |
|---|---|---|
| Google OAuth 2.0 start / callback | ⏳ Not implemented | Koi `/google` ya OAuth controller nahi. Sirf `GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI` env config hai |
| Token encryption utility | 🟡 Utility hai | `common/utils/crypto.util.ts` + spec; GoogleAccount token fields `*Encrypted` hain. Google flow mein use nahi hua |
| Account retrieval | ⏳ | Koi code nahi |
| Location retrieval / import | ⏳ | Koi code nahi |
| Token refresh / revocation handling | ⏳ | `GoogleConnectionStatus` enum (ACTIVE, REAUTH_REQUIRED, DISCONNECTED) schema mein hai, logic nahi |
| Disconnect Google account | ⏳ | Koi endpoint nahi |

### C. Business Profile Management (field-level)
Detail mein field-wise Google API mapping doc 03 mein hai. Abhi backend mein koi profile read/update endpoint nahi hai. `Location` model mein sirf `name`, `address`, `primaryCategory` hain.

### D. Review Management
| Feature | Status |
|---|---|
| Review ingestion from Google | ⏳ (`Review` model + `SyncCheckpoint` + `Location.lastReviewSyncAt` schema mein hain) |
| Central review list, filters (rating, location, reply status) | 🟡 Frontend `ReviewsPage.tsx` UI hai; data "Awaiting Backend Reviews API" dikhata hai |
| Unanswered detection | ⏳ (`ReviewStatus.NEW` enum hai, logic nahi) |
| Reply publish to Google | ⏳ |
| Dedup via `@@unique([locationId, googleReviewId])` | 🟡 Schema constraint hai |

### E. AI Review Assistant
| Feature | Status |
|---|---|
| Gemini SDK | 🟡 Dependency + `GEMINI_API_KEY` config; koi call nahi |
| Positive review auto-reply (policy gated) | ⏳ Schema: `Location.autoPilotEnabled`, `minAutoPublishRating`, `maxAutoPublishRating`, `ReplyMode` |
| Negative review draft + human approval | ⏳ Schema: `ReviewStatus.PENDING_APPROVAL`, `APPROVED`; `ReviewAudit` |
| Sensitive complaint escalation | ⏳ `ReviewStatus.ESCALATED` enum |
| Sentiment, classification, summary | ⏳ `Review.sentiment` field |
| Frontend page | 🟡 `AiAssistantPage.tsx` UI-only |

### F. Content Management (posts)
⏳ Koi schema model ya code nahi. Proposed (📝) — Google Local Posts API ki availability verify karni hogi (doc 03).

### G. Analytics aur Reporting
| Feature | Status |
|---|---|
| Subscription usage metrics (connected accounts, locations, reviews, AI responses, API ops) | ✅ `GET /organizations/:id/usage` |
| Connected accounts / locations count | ✅ (`_count` in org detail) — count hai, sync nahi |
| Rating distribution, review trends, location performance | ⏳ `AnalyticsPage.tsx` UI-only |
| Google performance metrics | ⏳ (doc 03) |

### H. Team Management — permissions doc 04 mein.

### I. Subscription aur Billing

| Feature | Status | Evidence |
|---|---|---|
| Plan list (`GET /plans`) | ✅ | `subscriptions.controller.ts` |
| Current subscription (`GET /organizations/:id/subscription`) | ✅ | same |
| Platform: create plan, assign subscription | ✅ | `platform-admin.controller.ts` (`POST /platform/plans`, `POST /platform/organizations/:id/subscriptions`) |
| Billing status | 🟡 | `GET /organizations/:id/billing/status` — `paymentGateway` provider `null` return karta hai |
| Payment gateway (Stripe/Razorpay etc.) | ⏳ Not integrated; `BillingService` 503 `ServiceUnavailableException` throw karta hai |
| Starter / Growth / Business / Enterprise | 🟡 Plan names platform admin ke through create hote hain; seed data verify nahi kiya |

**Note:** Plan names `Starter/Growth/Business/Enterprise` requirement mein hain; code mein hardcoded nahi mile. Ye data DB mein manually/platform admin se create hoga.

### J. Platform Super Admin
| Feature | Status | Evidence |
|---|---|---|
| Organization list + status change | ✅ | `GET /platform/organizations`, `PATCH .../status` |
| Plans create/list | ✅ | `/platform/plans` |
| Subscription assign | ✅ | `/platform/organizations/:id/subscriptions` |
| Platform configs (get/put) | ✅ | `/platform/configs` (secret-like keys filter ho jaati hain) |
| Platform audit logs | ✅ | `/platform/audit-logs` |
| User management | ⏳ | Platform-level user list/suspend endpoint nahi mila |
| Platform analytics | ⏳ | Frontend `PlatformDashboardPage.tsx` hai; backend analytics endpoint nahi mila |
| API integration monitoring / sync monitoring | ⏳ | Sync nahi hai to monitor bhi nahi |
| Health check | ✅ | `GET /health` (Postgres + Redis) |

## 5. Verified facts vs assumptions

| Type | Statement |
|---|---|
| **Verified (code)** | Backend routes, Prisma models, guards, env validation, Redis/BullMQ connection setup — sab code se confirm kiya gaya. |
| **Verified (code)** | Google OAuth, Gemini calls, review sync, location sync — code mein implement nahi hain. |
| **Assumption** | Tests pass hote hain ya nahi — maine `vitest run` execute nahi kiya. Test count sirf spec files ki ginti hai. |
| **Recommendation** | Doc 05 roadmap mein. |

## 6. Non-goals (abhi ke scope mein nahi)
- Frontend pages ko "complete" maanna (ye UI shell hain).
- Payment processing actual mein karna.
- Production deployment setup.
