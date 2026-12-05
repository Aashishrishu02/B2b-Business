# 04 — Database aur Multi-Tenant Architecture

**Source:** `server/prisma/schema.prisma` aur migration `20261205052547_saas_foundation`.
**Note:** Ye document schema ko sirf padhta hai; koi migration run nahi kiya gaya, koi schema change nahi kiya gaya.

---

## 1. Existing models (verified)

| Group | Models | Purpose |
|---|---|---|
| Platform | `PlatformAdmin`, `PlatformRefreshSession`, `PlatformConfig` | Super admin auth aur system settings |
| Users/Auth | `User`, `RefreshSession`, `PasswordResetToken`, `EmailVerificationToken` | User auth |
| Tenancy | `Organization`, `OrganizationMembership` | Workspace aur membership (role) |
| Billing | `Plan`, `PlanLimit`, `Subscription`, `UsageRecord` | Plan, limits, usage |
| Audit/Notify | `AuditLog`, `Notification` | Audit trail aur notifications |
| GBP (foundation) | `GoogleAccount`, `Location`, `Review`, `ReviewAudit`, `SyncCheckpoint`, `OutboxEvent` | GBP domain (schema ready, data flow nahi) |

## 2. Relationship diagram (existing)

```mermaid
erDiagram
  User ||--o{ OrganizationMembership : has
  Organization ||--o{ OrganizationMembership : has
  User ||--o{ RefreshSession : owns
  User ||--o{ PasswordResetToken : requests
  User ||--o{ EmailVerificationToken : requests
  Organization ||--o{ Subscription : has
  Plan ||--o{ Subscription : "assigned as"
  Plan ||--o{ PlanLimit : defines
  Subscription ||--o{ UsageRecord : tracks
  Organization ||--o{ UsageRecord : owns
  Organization ||--o{ AuditLog : owns
  User ||--o{ Notification : receives
  Organization ||--o{ Notification : scopes
  Organization ||--o{ GoogleAccount : connects
  GoogleAccount ||--o{ Location : provides
  Location ||--o{ Review : has
  Location ||--o{ SyncCheckpoint : tracks
  Review ||--o{ ReviewAudit : logs
  Review ||--o{ OutboxEvent : emits
  User ||--o{ ReviewAudit : acts
  PlatformAdmin ||--o{ PlatformRefreshSession : owns
  PlatformAdmin ||--o{ PlatformConfig : updates
```

## 3. Organization ownership aur tenant isolation

| Table | Tenant key | Direct FK to Organization? | Isolation path |
|---|---|---|---|
| `OrganizationMembership` | `organizationId` | Yes | Direct |
| `Subscription` | `organizationId` | Yes | Direct |
| `UsageRecord` | `organizationId` | Yes | Direct |
| `AuditLog` | `organizationId` (nullable) | Yes | Direct |
| `Notification` | `organizationId` (nullable) | Yes | Direct |
| `GoogleAccount` | `organizationId` | Yes | Direct |
| `Location` | `organizationId` + `googleAccountId` | Yes | Direct |
| `Review` | — | **No direct FK** | `Review → Location → Organization` |
| `ReviewAudit` | — | No | `→ Review → Location → Organization` |
| `SyncCheckpoint` | — | No | `→ Location → Organization` |
| `OutboxEvent` | — | No (`reviewId` nullable) | **Risk:** rows with `reviewId = NULL` org se link nahi hote |

### Observation (risk)
1. `Review` mein `organizationId` denormalized nahi hai. Har review query `location` join ke through hogi; ek bhool se cross-tenant leak ho sakta hai. **Recommendation (📝):** future query helper mein hamesha `where: { location: { organizationId } }` enforce karein; ya denormalized `organizationId` add karein (schema change — approval ke baad).
2. `OutboxEvent` mein `organizationId` nahi hai. Multi-tenant worker ke liye `payload` ke andar ya new column mein org id hona chahiye (📝).
3. `Location.googleResourceName` `@unique` hai (global). Ye theek hai kyunki Google resource name globally unique hai, lekin ek Google location do organizations mein connect nahi ho sakti — ye business rule decide karna hoga.

## 4. Google account connections

- `GoogleAccount`: `accountResourceName` (unique per org), `accessTokenEncrypted`, `refreshTokenEncrypted` (Text), `accessTokenExpiresAt`, `scopes String[]`, `status` (ACTIVE / REAUTH_REQUIRED / DISCONNECTED).
- Same Google account ek org mein ek hi baar; alag orgs mein same account ho sakta hai (unique sirf org+resource name par hai) — ye design choice confirm karein.
- `onDelete` `Organization → GoogleAccount`: Cascade. `GoogleAccount → Location`: **Restrict** (account delete karne se pehle locations hatane honge).

## 5. Location mapping

- `Location`: `googleAccountId`, `googleLocationId`, `googleResourceName` (unique), `name`, `address`, `primaryCategory`, `isActive`, `replyMode` (MANUAL / AUTO_PILOT), `autoPilotEnabled`, `minAutoPublishRating` (default 4), `maxAutoPublishRating` (default 5), `lastReviewSyncAt`.
- Unique: `(googleAccountId, googleLocationId)`.

**Note:** `replyMode` aur `autoPilotEnabled` dono hain — redundant lag sakte hain. Senior ke saath decide karein ki source of truth kaun hai (📝).

## 6. Review storage

- `Review`: `googleReviewId` (unique per location), `starRating` (Int), `comment`, `aiDraft`, `finalReply`, `publishedReply`, `status` (ReviewStatus enum), `sentiment`, `googleCreatedAt`, `googleUpdatedAt`, `publishedAt`, `lastPublishError`.
- Indexes: `(locationId, status, googleCreatedAt)`, `(status, createdAt)`.
- `starRating` ke liye DB-level CHECK (1–5) nahi dikha — application validation chahiye (📝).

## 7. AI response storage
- AI draft: `Review.aiDraft`. Final: `Review.finalReply`. Published: `Review.publishedReply`.
- Audit: `ReviewAudit` (action enum: AI_DRAFT_CREATED, APPROVED, REJECTED, AUTO_APPROVED, PUBLISHED, …).
- Gemini token/usage tracking ke liye `UsageMetricType.AI_RESPONSES_GENERATED` exist karta hai.
- Prompt/response raw text store karne ka policy abhi define nahi (📝 privacy review).

## 8. Subscription relationships
- `Plan` (code unique) → `PlanLimit` (per metric, unique `(planId, metricType)`).
- `Subscription`: org + plan; `onDelete` plan = **Restrict** (plan use mein ho to delete nahi).
- `UsageRecord`: unique `(organizationId, metricType, periodStart, periodEnd)` — per-period counter.

## 9. User permissions
- `OrganizationRole`: OWNER, ADMIN, MANAGER, STAFF, VIEWER.
- `MembershipStatus`: ACTIVE, INVITED, SUSPENDED, REVOKED.
- Platform roles alag: `PlatformRole` (SUPER_ADMIN, PLATFORM_ADMIN, SUPPORT) — isolated.

## 10. Synchronization jobs
- `SyncCheckpoint`: `(locationId, syncType)` unique; `nextPageToken`, `cursor`, `lastSyncedAt`.
- `OutboxEvent`: `eventType`, `payload`, `status`, `attempts`, `availableAt`, `lastError`. Index `(status, availableAt)`.
- Job run history table abhi nahi hai (📝).

## 11. Missing models / fields (proposed — no change made)

| Missing | Why | Priority |
|---|---|---|
| Organization-level AI settings (tone, auto-pilot default, escalation keywords) | Requirement "Its own AI settings" | High |
| Review denormalized `organizationId` (or enforce via query helper) | Tenant isolation hardening | High |
| `OutboxEvent.organizationId` | Multi-tenant worker safety | High |
| Post / ContentItem model | Content management | Medium |
| Escalation / Task model (assignee, due date) | Human escalation workflow | Medium |
| SyncRun (job history: start, end, status, error count) | Sync monitoring for Super Admin | Medium |
| Payment provider fields on Subscription (`providerCustomerId`, `providerSubscriptionId`) | Billing integration | Medium |
| Google token key version (for key rotation) | Token encryption maintenance | Low |
| Performance metric snapshot table | Analytics from Google | Medium (after API verification) |

**"Duplication avoid" rule:** `Notification` aur `AuditLog` existing hain — naye reporting/notification tables mat banayein.

## 12. Migrations
- Migration folder: `20261205052547_saas_foundation`. Ye repo mein hai.
- Is document ke liye migration status (applied/not applied on which DB) **verified nahi** — DB connect nahi kiya gaya. Check karein: `prisma migrate status` (read-only; user khud run kare).
