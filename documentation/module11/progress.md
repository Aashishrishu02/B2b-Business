# Module 11 — implemented and verified locally

## Implemented

Persistent recipient-specific in-app notifications support category, severity, business/location scope, related entity, creation/read/archive timestamps and unique event/recipient deduplication. Existing schema and existing email/SMS adapters are reused. Platform recipients and preferences use a separate additive migration; no existing applied migration was edited.

Platform and tenant endpoints use existing JWT and session-version checks. Every list, count, mutation and resource action rechecks effective notification permissions, active business membership/assignment and existing agency/location policy. Revoked access hides previously delivered business data. Resource navigation is generated from a fixed application route map after checking the target module permission; arbitrary stored URLs are never followed.

Notification projection reuses durable AuditLog, ReviewAudit and sync outcomes. BullMQ notifications queue runs every 15 seconds with persistent source cursors. New sources start at installation time, avoiding unsolicited historical replay. Idempotent delivery permits retry after failure. Review ingest/update, negative reviews, AI drafts, approval/rejection, Auto-Pilot approval, assignment, escalation, publishing failure, Google OAuth/connect/disconnect/reauthorization, sync outcomes and quota/access categories are integrated. OAuth notices explicitly distinguish authorization from data synchronization. AI terminal failure writes a durable sanitized event. Workflow outcome interception records Posts, Media, Reports and quota failures. Recurring generation and scheduled publication blocked outcomes are persisted. Successful remote review publication is deliberately not inferred from historical audit records. No live publishing is enabled.

Bulk upload successes group by business/location/minute. Stored review data supplies daily unanswered-review reminders and significant weekly rating-decline alerts. Super Admin can configure unanswered threshold and rating decline; absent Google metrics are never invented.

Header bell, recent dropdown, center page, unread/important/all filters, business/location/category/date filters, pagination, read/unread/read-all/archive, authorized navigation, responsive states, preferences and team/policy settings are implemented. Polling runs every 20 seconds through existing refresh-aware API clients and cleans up on identity change/unmount. Settings links to /settings/notifications. Permission builder uses the expanded server catalog.

Preferences: in-app, email intent, important-only, categories, muted business/location lists. Team settings require notifications.manage_team; global alert policies require notifications.manage_policies and Super Admin. Mandatory personal SECURITY notices bypass preference/category/mute settings but never bypass account status, notification permission or scope restrictions. Personal account notices contain generic security/team text and no business/location details. Notification emails are never sent; API availability is explicitly false. The pre-existing transactional delivery adapter is unchanged.

## APIs

Base paths: /api/v1/notifications (tenant, x-organization-id required) and /api/v1/platform/notifications (platform).

- GET / — page, limit, filter=unread|important|all, organizationId, locationId, category, from, to
- GET /unread-count; GET /options
- PATCH /:id — action=read|unread|archive
- POST /read-all
- GET /:id/action — reauthorized resource destination
- GET/PATCH /preferences
- GET/PATCH /team/:owner — user:UUID or platform:UUID; backend scope checks apply
- GET/PATCH /policies — Super Admin only

Permissions: notifications.view_own, notifications.manage_own_preferences, notifications.view_business, notifications.manage_team, notifications.view_system, notifications.manage_policies. Each is independently assignable; system/policies are platform-only. Super Admin retains full control.

Schema migrations: 20261212140000_module11_notifications and 20261212141000_module11_preferences_platform. Added platform recipient with exactly-one-recipient constraint, NotificationPreference and NotificationProjectionCursor. Prisma client regenerated.

## Verification actually performed

Verified PostgreSQL server data directory /tmp/b2b-module11-qa-pg, localhost 16444, user module11qa before creating b2b_module11_qa. Applied migrations only there. Local Redis used port 16445 DB 15. No production/Neon connection. The initialization required sandbox escalation for PostgreSQL shared memory; Chrome similarly required escalation for browser startup.

- Nine isolated integration groups pass: persistence/deduplication; recipients; business/location/user/platform isolation; preferences and mandatory security; authenticated list/count/read/unread/read-all/archive; foreign-ID rejection; actual post controller event; honest blocked publishing; media/report hooks and stored quota outcomes; team/policy access; projection cursors; access, permission and session revocation.
- Full AppModule initialized successfully with isolated PostgreSQL/Redis and external provider configuration disabled.
- Chrome verified notification center at 390, 768 and 1440 pixels without horizontal overflow; settings at the same widths; dropdown; list and unread count updating after one real polling interval; bell removal on logout. Screenshots and browser-checks.json saved here. Browser uses actual notification endpoints with synthetic local recipients; it mounts notification components in context providers rather than exercising unrelated login workflows.
- Backend and frontend final builds pass. Frontend retains a bundle-size warning.

Evidence: verification.json, boot-check.json, browser-checks.json, center-390.png, center-768.png, center-1440.png. Reproducible scripts: server/test/module11-verification.mjs, module11-boot.mjs, module11-browser.mjs. These require the explicit isolated local DB; browser script uses the temporary fixture seed file and never writes tokens into documentation.

## MVP limits

No live Google/AI/email verification or external delivery. Outcome projection may take about 15 seconds plus the frontend polling interval. Mutable sync/connection sources reflect persisted state, so intermediate states that change between projection passes may be coalesced. Performance alerts use persisted review ratings and unanswered counts only. Team preference editor accepts an account reference; permission builder remains the primary control for granting/revoking notification access. No optional digest scheduling or email transport added. Local fixture data remains isolated for review. No commits, pushes or deployment.
