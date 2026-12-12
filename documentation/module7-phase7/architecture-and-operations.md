# Internal GBP platform — Module 7

## Scope and evidence

This repository implements one internal management application: public homepage, direct Google authentication for allowlisted Super Admins, Team Sign In, and a unified management dashboard. Public customer registration and subscription onboarding remain disabled. Team passwords are assigned permanently by Super Admin; no first-login change or self-service reset is part of the internal workflow.

Implementation is ahead of the deployed backend reported at a4cfe32. Local PostgreSQL/Redis integration uses synthetic fixtures and injected Google/Gemini transports. Mocked publication is not live Google verification. Production migration matching was reported in the historical Phase 4.1 audit; fresh checksum and backup verification remain pending authorized external checks. See ../module7-phase7-progress.md for exact results and unfinished acceptance criteria.

## Architecture

React/TypeScript/Vite renders route-split pages within the unified shell. NestJS/TypeScript exposes platform and tenant APIs. Separate JWT audiences, current session versions, granular permissions, business assignments and tenant location scopes protect access. Prisma/PostgreSQL stores review revisions, draft versions, approval snapshots, publishing attempts, usage and audit history. Transactional outbox rows feed BullMQ on Redis. Review-processing and publishing processors execute background work; publishing reconciles remote state before writes.

Super Admin connects a verified Google identity, manages businesses/accounts/locations, assigns team permissions and passwords, and grants automation consent. GBP synchronization is separate from OAuth authorization: successful sign-in does not prove API quota or synchronization success. Quota-zero and revoked authorization must remain visible as operational failures.

## Automation lifecycle

New or meaningfully changed synchronized reviews create revision-specific processing outbox events. Unchanged historical synchronization does not reactivate processing; existing replies are protected. DISABLED and MANUAL prevent automatic AI processing. APPROVAL_QUEUE produces drafts for human review. AUTO_PILOT requires explicit consent, eligible rating (4–5), low risk, valid analysis, no safety warnings, current effective policy, Emergency Stop inactive and both publishing gates enabled. Negative/high-risk/uncertain reviews require human handling or escalation.

Gemini content is untrusted and must pass safety checks. AI quota reservation and settlement use persisted idempotency keys. Organization advisory locks serialize reservation, settlement and release. The integration suite exercises duplicate reservation/settlement and quota exhaustion; it does not certify all external model output.

Approvers and publishers are separate permissions. Approval stores actor, review revision, draft version and approved content; publication snapshots that content. Publishers need publish permission; they do not inherit approval permission. Workers revalidate current actors, assignments and snapshots. Permission changes/deactivation invalidate sessions and queued human authorization.

Inherited policy identities include both parent and local revisions. Independent overrides retain local identities; switching inheritance changes identity. Material tone, language, rating and instruction changes revoke consent. Legacy inherited queued drafts using the former local-only revision fail closed and need reprocessing. Int identity overflow blocks publication.

## Operational controls

Canonical database configuration keys are automation.global_emergency_stop and automation.live_publishing_enabled. Process LIVE_GBP_PUBLISH_ENABLED=false remains mandatory for this release. Both process and database gates must allow execution before an external write. Stop/gate/policy failures block attempts. Disabling Stop does not automatically authorize replay of blocked attempts; explicit review/retry is required.

Remote GET precedes PUT. Matching remote content reconciles success; different external content is preserved. Timeout/transient outcomes require remote verification; uncertain terminal outcomes require explicit reconciliation. Delayed retries are bounded using persisted attempts, because BullMQ DelayedError does not increment attemptsMade. No guaranteed exactly-once external publication is claimed. A remote write and local transaction cannot be atomic. Policy/consent/permission changes can still race with an in-flight external request. Redis lock expiry during long calls and infrastructure interruption require additional verification; do not treat basic queued worker restart as crash recovery certification.

## Dashboard and timeline semantics

Review and attempt aggregates use their local createdAt within inclusive from/to bounds. Trends show review creation cohorts and their current status, not publication-date event counts. Usage uses organization billing periodStart within the inclusive bounds, not precise per-request usage timestamps. Location views show AI usage unavailable; organization views label organization usage. Global BullMQ counts are available only to unfiltered unrestricted platform views. Scoped publishing attempt counts come from scoped PostgreSQL rows. Empty response rate is unavailable (null), not an invented percentage. Large-range trend queries currently read all matching rows; production volume/load validation remains necessary.

Activity Timeline merges review audits and policy history with authorized business/location filters and creation-date bounds. Actor-search pagination and full metric coverage still need final acceptance verification.

## Local development and isolated verification

Install each project's lockfile dependencies with npm ci. Generate Prisma from server using the supported Prisma CLI only under the intended explicit environment. Frontend npm run dev; backend npm run start:dev. Never point automated QA at ordinary development or production credentials.

QA uses PostgreSQL b2b_m7_p7_qa and exclusively owned loopback Redis 16379/15. Run from repository root:

```sh
node documentation/module7-phase7/isolated-command.mjs ./node_modules/.bin/vitest run --config vitest.config.runtime.ts
node documentation/module7-phase7/isolated-command.mjs npm test
node documentation/module7-phase7/isolated-command.mjs npm run test:e2e
```

The launcher allowlists child environment, explicitly sets both database URLs, asserts QA isolation, verifies connected PostgreSQL identity and absence of other sessions, and checks Redis PID/PONG/sole-client ownership. Nest ignores env files; dotenv preload targets /dev/null. Redis configuration rejects namespace fallback to another target in QA mode. All Google/Gemini integration transports are injected mocks. Queues/fixtures are uniquely identified and removed in finally. Never flush shared Redis or load private environment files for QA. The guard verifies ownership at launch, not exclusivity against future unrelated clients.

## Limitations and future work

Posts/Media/Analytics route availability does not establish complete feature behavior. Browser acceptance, all failure-injection scenarios, full authentication/security audit and production-scale aggregate performance remain tracked in the progress document. No Module 8 work is included. Live OAuth/GBP quota/synchronization, Gemini and infrastructure reliability require authorized external verification. The deployment runbook is preparation only and has not been executed.
