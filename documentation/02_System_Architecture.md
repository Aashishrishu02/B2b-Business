# 02 — System Architecture

**Legend:** ✅ Implemented · 🟡 Partial · ⏳ Pending · 📝 Proposed (diagram mein dotted/labelled)

Har diagram ke baad simple language mein explanation hai.

---

## 1. Overall SaaS architecture

```mermaid
flowchart LR
  subgraph Client
    FE[React + Vite Frontend ✅ UI shell]
    PA[Platform Admin Console ✅ UI]
  end
  subgraph Backend [NestJS Server]
    API[REST API /api ✅]
    AUTH[JWT Auth + Guards ✅]
    SVC[Domain Services ✅ org/membership/subscription/usage/audit]
    GOA[Google OAuth module ⏳]
    SYNC[GBP Sync Service ⏳]
    AI[Gemini AI Service ⏳]
    JOBS[BullMQ Workers ⏳ queues not created]
  end
  PG[(PostgreSQL ✅ migration applied in repo)]
  RD[(Redis ✅ connection, health check)]
  G[Google APIs ⏳ not called]
  GEM[Gemini API ⏳ not called]

  FE --> API
  PA --> API
  API --> AUTH --> SVC --> PG
  SVC -.-> RD
  GOA -.-> G
  SYNC -.-> G
  AI -.-> GEM
  JOBS -.-> RD
```

**Simple explanation:** Frontend browser mein chalta hai aur sirf REST API call karta hai. Backend ka har request pehle JWT check hota hai, phir tenant guard. Business logic services mein hai aur data PostgreSQL mein jaata hai. Redis abhi sirf health check ke liye connected hai; BullMQ queues/workers abhi create nahi hue. Google aur Gemini ke boxes dotted hain kyunki ye abhi implement nahi hain.

---

## 2. Multi-tenant organization architecture

```mermaid
flowchart TD
  U[User] -->|member of| M[OrganizationMembership<br/>role + status]
  M --> O1[Organization A - Restaurant Group]
  M --> O2[Organization B - Hotel Group]
  O1 --> GA1[GoogleAccount A1]
  O1 --> L1[Location A1-1]
  O1 --> SUB1[Subscription]
  O2 --> GA2[GoogleAccount B1]
  O2 --> L2[Location B1-1]
  O2 --> SUB2[Subscription]
  G{OrganizationMemberGuard} -. checks membership ACTIVE + org ACTIVE .-> O1
```

**Simple explanation:** Ek user kai organizations ka member ho sakta hai (membership table ke through). Har organization ke andar ka data (Google accounts, locations, subscriptions) `organizationId` se bandha hai. Request mein `organizationId` (route param ya `X-Organization-Id` header) aata hai, aur guard check karta hai ki user us org ka ACTIVE member hai. Agar nahi, to `TenantAccessDeniedException`.

---

## 3. Google OAuth flow (📝 Proposed — abhi implement nahi)

```mermaid
sequenceDiagram
  participant Admin as OWNER/ADMIN user
  participant FE as Frontend
  participant BE as NestJS Backend
  participant G as Google OAuth
  Admin->>FE: "Connect Google Account" click
  FE->>BE: GET /organizations/:id/google/oauth-url (📝)
  BE->>BE: state token generate (org + user bind, expiry)
  BE-->>FE: authorization URL
  FE->>G: redirect (scope: business.manage)
  G-->>BE: GET callback?code&state (📝)
  BE->>BE: state verify, code exchange
  BE->>G: token endpoint (client secret server-side)
  G-->>BE: access_token + refresh_token
  BE->>BE: encrypt tokens (crypto.util) → GoogleAccount row
  BE-->>FE: redirect to /locations with success
```

**Simple explanation:** Browser kabhi Google client secret nahi dekhta. Backend `state` token banata hai taaki callback ko sahi organization se jodha ja sake (CSRF se bachav). Tokens server par encrypt hokar DB mein store hote hain. Ye flow abhi sirf design hai; `googleapis` dependency installed hai par koi route nahi.

---

## 4. Google account aur location synchronization (📝)

```mermaid
sequenceDiagram
  participant Job as BullMQ job (📝)
  participant Sync as GBP Sync Service (📝)
  participant Acc as Account Management API (📝)
  participant Loc as Business Information API (📝)
  participant DB as PostgreSQL
  Job->>Sync: sync accounts for org
  Sync->>Acc: list accounts (token refresh if expired)
  Acc-->>Sync: accounts[]
  loop each account
    Sync->>Loc: list locations (readMask)
    Loc-->>Sync: locations[]
    Sync->>DB: upsert GoogleAccount + Location (unique keys)
  end
  Sync->>DB: update lastSyncedAt / status
```

**Simple explanation:** Account list aur location list Google se laakar DB mein upsert hoti hai. Unique keys (`organizationId + accountResourceName`, `googleAccountId + googleLocationId`) duplicate rows rokti hain. Exact endpoint names aur fields doc 03 mein "verification pending" hain.

---

## 5. Review synchronization (📝)

```mermaid
sequenceDiagram
  participant Sched as Scheduler (📝)
  participant Q as BullMQ queue (📝)
  participant RS as Review Sync Worker (📝)
  participant G as Google Reviews API (📝)
  participant DB as PostgreSQL
  Sched->>Q: enqueue per active Location
  Q->>RS: job(locationId)
  RS->>DB: read SyncCheckpoint (nextPageToken)
  RS->>G: list reviews (pageToken)
  G-->>RS: reviews[] + nextPageToken
  RS->>DB: upsert Review on (locationId, googleReviewId)
  RS->>DB: save SyncCheckpoint, Location.lastReviewSyncAt
  RS->>Q: enqueue AI processing for NEW reviews (📝)
```

**Simple explanation:** Har location ke liye reviews page-by-page fetch hote hain. `SyncCheckpoint.nextPageToken` se resume hota hai agar job beech mein fail ho. `(locationId, googleReviewId)` unique hai, isliye re-run par duplicate nahi banta.

---

## 6. AI review processing aur human approval (📝)

```mermaid
flowchart TD
  R[Review NEW] --> AIP[AI_PROCESSING]
  AIP --> CL{Classify: rating + sentiment + sensitivity}
  CL -->|Sensitive keywords / legal / safety| ESC[ESCALATED → human]
  CL -->|4–5 stars AND location.autoPilotEnabled AND policy pass| AUTO[AUTO_APPROVED → PUBLISH_QUEUED]
  CL -->|4–5 stars, auto-pilot off| PA[PENDING_APPROVAL]
  CL -->|1–3 stars| PA
  PA -->|human approve| APP[APPROVED → PUBLISH_QUEUED]
  PA -->|human reject/edit| PA
  APP --> PUB[Google reply publish 📝] --> PUBD[PUBLISHED]
  PUB -->|error| FAIL[FAILED + lastPublishError]
  AUTO --> PUB
```

**Simple explanation:** Positive review (4–5⭐) auto-publish sirf tab hoga jab location ka `autoPilotEnabled = true` ho aur policy check pass ho. Negative review (1–3⭐) hamesha human approval mein jaayega. Sensitive complaint ESCALATED hoga. Har status change `ReviewAudit` mein log hona chahiye (schema support karta hai).

**Note:** Schema mein `minAutoPublishRating` (default 4) aur `maxAutoPublishRating` (default 5) hain; 1–3 ke liye ye policy default se enforce hogi (implementation pending).

---

## 7. Background job architecture (📝)

```mermaid
flowchart LR
  API[API request] -->|enqueue| QS[QueueService ✅ defaults only]
  QS --> R[(Redis ✅ connected)]
  R --> W1[sync-accounts worker ⏳]
  R --> W2[sync-reviews worker ⏳]
  R --> W3[ai-process worker ⏳]
  R --> W4[publish-reply worker ⏳]
  W4 --> OB[(OutboxEvent table ✅ schema)]
  W1 & W2 & W3 & W4 --> DB[(PostgreSQL)]
```

**Simple explanation:** Code mein `QueueService` sirf default job options deta hai aur `BullModule` connection setup hai (`queue.module.ts`). Koi queue register nahi hai aur koi worker/processor nahi hai. `OutboxEvent` table (status PENDING/PROCESSING/COMPLETED/FAILED, attempts, availableAt) "transactional outbox" pattern ke liye schema mein hai — ye ensure karega ki DB update aur external publish consistent rahein.

---

## 8. Subscription aur billing workflow

```mermaid
sequenceDiagram
  participant PA as Platform Admin ✅
  participant API as Backend ✅
  participant DB as PostgreSQL ✅
  participant PG as Payment Gateway ⏳
  PA->>API: POST /platform/organizations/:id/subscriptions ✅
  API->>DB: create Subscription (TRIALING/ACTIVE) ✅
  Note over API,PG: Gateway checkout / webhook ⏳ not implemented
  API->>DB: UsageRecord per period ✅ (schema + usage API)
  API-->>PA: limits enforced via PlanLimit (📝 enforcement check)
```

**Simple explanation:** Abhi subscription platform admin manually assign karta hai. Payment gateway integration (checkout, webhook se status update, PAST_DUE handling) pending hai. Usage limits (`PlanLimit`) ka enforcement hook abhi verify nahi kiya gaya.

---

## 9. Architecture decisions summary

| Decision | Status | Reason |
|---|---|---|
| Modular monolith (NestJS modules) | ✅ | Ek codebase, clear module boundaries |
| Tenant scoping at guard + query | ✅ | Doc 04 |
| Token encryption at rest | 🟡 utility ready | Google flow pending |
| Outbox for publish | 📝 | Schema ready |
| Worker separation (BullMQ) | 📝 | Connection ready |
