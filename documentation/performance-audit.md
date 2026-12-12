# Performance audit — partial implementation, 2026-12-12

Local production builds measured before and after changes:

| Metric | Before | After |
| --- | ---: | ---: |
| Entry JavaScript | 978.58 kB | 474.18 kB |
| Entry gzip | 286.39 kB | 146.46 kB |

Five eagerly imported screens now load on demand: posts, media, analytics, notifications and notification preferences. Charts now occupy a separate 420.40 kB chunk. Total downloaded code for users visiting these screens is not reduced by the same amount.

Notification bell and center now skip hidden-tab ticks, prevent overlapping requests within each component, and guard polling after logout. Existing identity cleanup and access-denied handling remain. Polling between the two components is not consolidated; visibility resumes on the next 20-second tick.

Both frontend and backend production builds passed. No authenticated browser verification performed. Existing dirty files were preserved with targeted edits in App.tsx, NotificationBell.tsx and NotificationCenterPage.tsx.

Backend inspection: notification list already paginates (maximum 50), resolves authorization before reads, and runs rows/count/unread queries concurrently. Existing Google worker code has job deduplication and stale-job handling. These observations do not establish end-to-end correctness or latency.

Remaining audit: authenticated dashboard/login/navigation/business switching, all eleven module flows, mobile layouts, database query timings/plans, N+1 analysis, Redis caching and invalidation, token refresh concurrency, Google quota/pagination/incremental behavior, Neon pool configuration, CPU/memory and external-service latency. No claims of API latency targets or complete audit coverage are made. No database, infrastructure, publishing or AI operations were executed. Hosting/network effects cannot be inferred from local bundle measurements.

## Phase 2 — limited local backend pass

Verified local PostgreSQL via `current_setting('data_directory')`: `/tmp/b2b-module11-qa-pg`, loopback port 16444, database `b2b_module11_qa`. No Neon access. Reproducible read-only benchmark: `cd server && node test/performance-local.mjs` after build. It invokes analytics with a fixture Super Admin and real permission resolution; these are service timings, **not authenticated HTTP timings**.

| Analytics invocation | Before | After |
| --- | ---: | ---: |
| First invocation | 25.49 ms | 20.54 ms |
| Five warm invocations, median | 2.44 ms | 2.33 ms |

Small existing fixtures and six samples do not establish a statistically significant improvement or production performance. No caching justified by these measurements. Analytics queries now select review/audit and publishing-attempt fields used by the response, and restrict Google media rows to the requested creation-date interval while selecting only creation time. Query count remains unchanged. Historical review totals and media reuse semantics are preserved. Existing analytics aggregation still loads historical reviews and posts; this remains a scaling concern.

Files changed in this pass: `server/src/analytics/analytics.module.ts`, `server/test/performance-local.mjs`, this report. Backend and frontend builds passed after changes.

Still incomplete: dashboard HTTP, business/location/review listings, unread count, switching, SQL timing/count instrumentation, duplicate frontend request measurement, browser/mobile verification, safe Redis invalidation and database-first flow verification across all modules. No results for those paths are implied by the analytics measurement. No infrastructure, migrations, live providers, AI or publishing operations performed. Local service timing excludes HTTP authentication middleware, hosting cold starts, network round trips and external latency.

## Authenticated application pass — real browser and HTTP

Ran the complete Nest application on 127.0.0.1:5092 and actual Vite React application on 127.0.0.1:5192. Verified PostgreSQL data directory `/tmp/b2b-module11-qa-pg` before starting; Redis is a dedicated process on 16446, DB 14. Used a synthetic password-authenticated Super Admin and existing synthetic businesses. External DNS is rejected by the harness; Google/AI credentials disabled. No production infrastructure or migrations touched.

Chrome DevTools inspected actual application navigation at 1440 and 390 pixels: dashboard, businesses, locations, reviews, posts, media, analytics. All routes opened with no horizontal overflow. Baseline and final resource traces are in `documentation/performance/browser-{before,after}.json`; request-level backend SQL counts and durations in `http-{before,after}.jsonl`. After log includes additional verification runs, so use browser resource sequences for request-count comparisons.

| Observation | Before | After |
| --- | ---: | ---: |
| Browser API resource requests, complete desktop/mobile sequence | 59 | 48 |
| Distinct API URLs in sequence | 22 | 22 |
| Slowest browser API resource in sequence | 49.10 ms | 17.80 ms |
| Business overview SQL statements/request | 27 | 25 |
| Eight simultaneous identical read consumers | 8 HTTP requests | 1 HTTP request |

Backend HTTP medians from recorded GET requests (small synthetic fixtures, differing sample counts; descriptive, not statistical claims):

| Endpoint | Before ms | After ms |
| --- | ---: | ---: |
| Platform dashboard overview | 18.89 | 14.46 |
| Business list (15/page) | 9.75 | 8.97 |
| Business location list | 3.77 | 4.29 |
| Business overview | 14.89 | 12.49 |
| Reviews (15/page) | 7.33 | 7.24 |
| Posts list | 3.93 | 3.23 |
| Media list | 4.78 | 5.08 |
| Analytics | 6.64 | 5.22 |
| Notification list + unread count | 12.56 | 10.12 |

### Implemented

- Shared simultaneous identical GET transport requests within each authenticated Axios instance. Keys include full URL/params, authorization token, organization header and response type. No persistent result caching: every later read still revalidates backend permissions. Requests with cancellation signals or blobs bypass sharing. Responses are cloned for separate consumers.
- Tenant bootstrap now fetches profile, organizations and invitations concurrently, removing a sequential HTTP round trip.
- Local Suspense boundary around shell content keeps header/sidebar available during lazy route loading.
- Platform business tabs receive their intended tab synchronously, avoiding the initial default-overview render before URL effect updates.
- Business location switches abort prior requests; generation/business checks still reject stale responses. Logout aborts outstanding switch reads. Analytics clears old-scope data and aborts obsolete reads.
- Dashboard derives total review count and weighted average from its existing rating histogram, eliminating separate count and average SQL queries without changing output fields.

### Verification and practical limits

Both builds passed. Actual restricted-manager signed JWT request for an unassigned business returned **403** after successful authentication. Browser business selection changed South to North within a 253 ms observation window (includes fixed 250 ms wait; not a precise completion metric). Desktop/mobile navigation passed basic overflow checks. Google sync was not invoked; inspected read paths use persisted Prisma records, and existing BullMQ enqueue locking/deduplication remains unchanged. Media explicitly reports stored-only data.

SQL instrumentation counts real pg client calls. Initial baseline timing instrumentation missed callback-based query completion: baseline SQL duration zeros are unavailable, not zero-cost queries. Corrected after instrumentation captures durations; parallel query totals can exceed request wall time. Example business overview after median accumulated SQL duration in the first comparison was 39.53 ms across 25 calls. No before/after SQL-duration claim is made.

The old phase5 authorization suite failed all four cases during fixture setup (`notificationPreference.upsert` absent in its in-memory Prisma mock). This does not constitute passing regression coverage; the real HTTP restricted-business check is separate. Login succeeded over real HTTP; login-to-dashboard timing currently contains fixed browser observation waits and is **not** reported as a precise paint measurement. Page-ready and location-switch latency need more precise instrumentation. Automated Google login was intentionally excluded.

No Redis result cache added: local reads were already in the low tens of milliseconds; invalidation complexity is not justified by these fixtures. No persistent frontend business-data cache introduced. Remaining scaling risks: 25-query business overview requested across several tabs, full historical analytics scans, unbounded studio/media datasets and gallery blob downloads. These require realistic isolated dataset measurements and pagination/UI changes before claiming resolution. Request sharing removes simultaneous duplicates, not repeated reads at different times. Tenant bootstrap concurrency is build-verified; tenant end-to-end timing remains unmeasured.

Hosting limitation: these local development-browser measurements exclude Neon round-trip latency, hosting cold starts, production data volume and remote external service latency. Local results do not reproduce multi-second website slowness. Production traces would be needed to attribute that reported delay; none were accessed. Reproduction harnesses: `server/test/performance-app.mjs`, `performance-browser.mjs`, `performance-browser-extra.mjs`, `performance-http.mjs` (Chrome CDP port 59292). No publishing, billable AI, commits or deployment occurred.

## Google login targeted fix

Confirmed code-path bottleneck: `completeGoogleLogin` waited for exchange → redundant `/platform/me` → business portfolio → selected-business locations before allowing the callback redirect. The exchange already supplies the verified admin profile. Removed `/me` and removed portfolio/location loading from the redirect barrier; those reads continue asynchronously with existing authorization and scope checks. The dashboard shell can mount after exchange. This is a confirmed sequential dependency, **not a measured attribution of the reported real-login elapsed time**.

Backend callback already queues FULL_SYNC through BullMQ and does not await actual Google data synchronization. Added a 15-minute successful FULL_SYNC freshness check scoped to connection and organization: recent success returns accurate `UP_TO_DATE`; otherwise existing queue deduplication is used. Manual sync unchanged. Connection persistence, stable-subject binding, verified email/ID token/audience checks, allowlists, active Super Admin lookup, refresh session persistence and audit remain mandatory before exchange code creation.

Added safe backend `google_login_timing` records for token exchange, identity verification, admin lookup, subject binding, session/audit, connection persistence, enqueue/freshness, exchange persistence. Records contain only stage and milliseconds. First timing starts after OAuth state validation, so Redis state validation and total callback time are not included. Added browser Performance entries `google-session-exchange` and `google-portfolio`. No credentials/codes are included in timing names or values.

Configuration inspection only: server/.env contains an earlier localhost PostgreSQL assignment followed by a Neon pooled hostname assignment; standard dotenv uses the later file value absent an overriding process environment. DIRECT_URL is Neon direct. Redis config is localhost:6379; frontend API is localhost:5001. No remote database/Redis diagnostics or writes performed. Running-process configuration may differ. Remote per-query latency is a plausible amplifier of this sequential path, not yet a measured cause.

Verified backend/frontend builds after changes. Actual Google callback/token/session/browser before/after timings remain **unmeasured**; no live OAuth or sync triggered. Structural before/after: redirect awaited 1 exchange + 1 profile + 1 portfolio + optionally 1 location request; now waits for 1 exchange. No elapsed-time improvement is claimed. Mocked full OAuth verification is still outstanding.

Manual measurement on localhost:3001/5001: open DevTools Network, enable Preserve log, and open Performance panel before clicking Google sign-in. Complete Google interaction. Record backend callback TTFB separately from Google consent time, exchange endpoint duration, dashboard document/route paint, and dashboard API completion. In Console run `performance.getEntriesByType('measure').filter(e=>e.name.startsWith('google-')).map(e=>({name:e.name,ms:e.duration}))`. Match backend `google_login_timing` stage records for this login; do not copy URL query strings or request/response bodies containing credentials into reports. Compare a returning account and new account. Confirm dashboard shell remains usable while portfolio/queued sync loads. Real Google login can enqueue live sync when stale: perform this only when intentionally authorizing normal application behavior, not during isolated diagnostics.

## Missing reviews / actual remote diagnostics

Read-only diagnostics against the effective configured Neon pooled connection used PostgreSQL `default_transaction_read_only=on`. No remote writes, Google API calls, sync enqueue or synthetic data insertion performed. Actual persisted counts: 6 Review rows, 4 Location rows, all 4 have review-sync timestamps. One Google location occurs under two organizations with 3 stored reviews each; the other location occurs under both with 0 stored reviews. Stored totalReviewCount agrees (3 / 0), and current lastSyncError is null. This proves persistence exists and scope selection matters; it does not prove provider authenticity or the current Google API result.

Measured remote SELECT 1: first connection 4395.6 ms, subsequent 278.1 / 420.7 ms; second run first 4209.7 ms, subsequent 753.5 / 476.3 ms. Backend localhost:5001 health reports PostgreSQL 366 ms, Redis 1 ms, total HTTP 374.7 ms. Actual remote latency is a confirmed contributor to multi-roundtrip endpoint delays. No Redis/result cache added without permission-revocation/invalidation validation.

Confirmed defect: FULL_SYNC swallowed review synchronization exceptions and replaced them with zero fetched reviews, then continued toward COMPLETED. Removed that catch: review API/persistence failures now fail the worker job through existing error handling rather than reporting empty successful review synchronization. Pagination already follows Google nextPageToken; persisted review mapping uses local location ID plus Google review ID, and Reviews API constrains organization via location relation. Frontend platform Reviews maps the paginated response correctly and already renders name/rating/comment/date/status/actions. No default date-range filter exists on that endpoint.

Frontend fix: an API error without data no longer also displays the misleading empty-review state. Empty wording now explicitly identifies selected business vs location and directs checking scope/sync status. No cross-organization merging or synthetic reviews added.

Both builds passed after worker/UI changes. Actual authenticated Reviews response/display and all-page current browser waterfall remain unverified: no authenticated browser debugging session was available (CDP connection refused). Therefore exact cause of the user's hidden reviews is still unresolved; selecting the zero-review location is consistent with stored data but not confirmed. Current Google status/pagination responses were not requested. No before/after page-speed claim is made for these changes. Remote review synchronization would require explicit approval before execution.

Diagnostic source: `server/test/reviews-readonly-diagnostic.mjs` (read-only, prints row counts, association IDs, sync status and latency; never tokens or review content). Remaining work: authenticated browser selection/API comparison, authorization-aware query cache with mutation/access invalidation, realistic remote endpoint timings and targeted query reduction. Do not interpret this pass as completion of those outstanding tasks.

## Follow-up: guarded Redis cache implementation (not enabled)

Added opt-in `READ_CACHE_ENABLED=true` platform read cache using existing Redis, `READ_CACHE_NAMESPACE` (default b2b:read:v1), configurable 1–60 second TTL (default 15). Scope fingerprint includes current platform grants/assignments, actor and full URL; controller guards execute before lookup. Mutation responses increment an epoch; successful Google jobs increment the same epoch. Redis failures fall back to database. No auth endpoints/tokens cached. This cache remains OFF by default because integration verification, mutation failure/partial-sync invalidation, tenant/location restrictions and cache hit measurements are incomplete. Do not enable in the normal environment until these are verified. Frontend persistent query caching has not been implemented.

All Locations fix: location list completion now treats null as an explicit All Locations selection, rather than recovering a stale stored location hint via nullish fallback. No organization/location/review records changed or merged. This is a code-level selection correction; actual authenticated rendering of existing remote reviews remains unverified. No authenticated session was available to complete requested browser checks in this pass. No new performance measurements claimed.

## Continuation — shared frontend response cache (2026-12-12)

Extended the existing authenticated Axios adapter with bounded memory caching (200 responses per client, 15-second maximum reuse), immediate repeated-read responses and background refresh. Keys retain full request URL, parameters and identity/organization headers, so business/location IDs in routes or parameters remain isolated. Concurrent reads share transport, including consumers with cancellation signals; cancellation no longer aborts the shared transport. Mutations clear both clients before and after completion, including failures; generation checks prevent earlier reads from repopulating cleared caches. Logout, refresh failure, current-profile reads and observed 401/403 responses clear caches. Auth/profile and blob responses bypass result caching. No dependency added.

Backend and frontend production builds passed after the adapter implementation. No new browser or HTTP latency result is claimed. CDP discovery on localhost ports 59292 and 9222 returned no session. Actual authenticated persisted-review rendering, all eleven page navigation timings, loader behavior, background-result repaint and Redis HIT/MISS timings remain unverified. Background refresh updates the transport cache; mounted consumers receive updated data on their next read rather than via reactive subscriptions. Remote permission revocation is detected on background requests, but a previously authorized response can be displayed within the 15-second reuse window before revocation is observed. This remains a limitation requiring a server permission-version/push mechanism or blocking permission validation. Independent browser tabs do not share memory-cache invalidation.

Redis remains disabled: required isolated authorization, mutation/synchronization, expiration and failure tests have not passed. No environment settings changed. No Neon operations, synthetic reviews, Google synchronization, publishing, migrations, commits or deployment performed in this continuation. This is partial implementation, not completion of the requested verification.

## Authorization correction — final verification continuation

Removed frontend response reuse before current endpoint authorization. Recent tokens/cached grants cannot prove current business access. Shared concurrent GET deduplication remains; persistent response storage was removed. Any authenticated-client 401/403 clears shared requests and emits an authorization-rejection event; UnifiedShell unmounts route content and displays a reload-to-verify message while preserving header/sidebar. This deliberately trades immediate cached navigation for current backend authorization. No assertion of loader or repeated-navigation performance improvement is made.

No browser automation tool/session was available in this turn; requested the current authenticated development URL/debugging session from the user. Manual Google login was not started because the existing callback may enqueue FULL_SYNC, contrary to the no-synchronization constraint. Actual six-record Reviews rendering, eleven-page measurements, Redis isolated integration validation and local enablement remain outstanding. Redis stays disabled. No remote records changed or synchronization triggered.

Both backend and final frontend production builds passed in this continuation. Rendered-content rejection handling is build-verified, not browser-verified.

## Safe authenticated verification setup (2026-12-12)

Prepared a dedicated Chrome profile with loopback DevTools at http://localhost:9222 and opened http://localhost:3001/login. Existing endpoints were unavailable on initial check. Frontend remains the configured development server. Backend localhost:5001 now runs test/verification-app.mjs against a local read-only-export snapshot of Neon, containing the six existing persisted reviews. No synthetic reviews or fabricated sessions. Google OAuth identity verification, allowlists, stable-subject checks, active-admin checks, session issuance and authorization guards remain unchanged; login/session/audit writes target the local copy only. Sync enqueue and worker processing throw before provider synchronization; business mutations are blocked by verification middleware, and live reply publishing is explicitly disabled. Redis is isolated on loopback port 16446 DB 13; read caching remains off pending tests.

Installed PostgreSQL 18 export tools because PostgreSQL 16 pg_dump cannot export the version-18 source. Export used default_transaction_read_only=on. Local restore removed only the unsupported transaction_timeout setting for the existing version-16 local cluster. Snapshot archive is owner-readable only. Scripts: verification-snapshot.mjs, verification-restore.mjs, verification-app.mjs, verification-browser-open.mjs. No migrations, source records or production settings changed. Awaiting user completion of real Google login in the dedicated browser before authenticated Reviews and navigation checks. No new page timing or cache validation result yet.

## Authenticated completion checks — 2026-12-12

Used the user's actual Google-authenticated dedicated Chrome session against localhost:3001/5001 and the isolated snapshot, not fabricated authentication. Reviews verified for both Dousoft and Puma: populated location 3, empty location 0, All Locations 3. Each of the six persisted rows is represented within its owning business; no cross-business merge. Cards render reviewer, rating, comment and published reply. Confirmed missing review dates and added semantic time elements using googleCreatedAt; all three dates render per business. Switching away and returning preserves explicit All Locations. Screenshot: performance/reviews-authenticated.png; assertions: performance/reviews-verification.json. No review records changed.

Redis verification passed against dedicated loopback Redis databases/namespaces: MISS/HIT, distinct actor/business/location keys, tenant-request bypass, changed permission fingerprints, permission-resolution failure, successful and failed-partial mutation invalidation, synchronization epoch invalidation, TTL expiration, command failure and disconnected fallback. Fixed mutation invalidation to run before execution and after success/error; partial-sync failures now invalidate too. Redis read errors bypass caching rather than treating an unavailable epoch as a valid key. Expanded the existing whitelist to include the authorized business overview endpoint, previously accidentally excluded. No new modules added to cache coverage.

Real authenticated HTTP checks on isolated port 5002 also passed: identical three review IDs on MISS/HIT; unassigned business 403; foreign location yields zero records; removing assignment 403; denying reviews.view 403; after TTL, MISS. Temporary local role/grant/assignment changes restored in finally. No Neon writes. HTTP review list MISS 17.43 ms, HIT 4.20 ms; populated-location MISS 3.77 ms, HIT 1.95 ms; empty-location MISS 3.11 ms, HIT 1.85 ms. These are individual localhost samples, not production estimates. Actual guards and live local permission reads precede every cache lookup. Evidence: performance/http-cache-verification.json and performance/cache-isolation-verification.json. Synchronization invalidation was exercised via the same Redis epoch operation, without running a Google synchronization; mutation paths were exercised through the real interceptor with isolated handlers, not live business mutation routes.

Enabled READ_CACHE_ENABLED only in the running isolated local verification server, via VERIFICATION_READ_CACHE=true. Local main verification TTL 15 seconds; expiration HTTP server uses 3 seconds. No normal .env or production setting changed; default remains off. Sync enqueue/processing and business mutation protections remain active, publishing disabled.

Authenticated browser revocation test passed: a denied request removes all rendered review cards; header/sidebar remain visible. The actual Google-issued token was used, with temporary local database permission changes restored afterward. Evidence: performance/browser-revocation-verification.json. A reload is currently required after authorization rejection. Frontend does not reuse sensitive responses without current endpoint authorization.

All eleven routes were navigated in the actual configured frontend with Redis enabled. Both first-in-sequence and repeated passes settled without errors, with visible header and sidebar. Values below are DOM-ready observations: no pending XHR, no recognized loading label, stable text on two polls 50 ms apart. They include about 100–150 ms of observation overhead, are not exact paint timings, and are not a cold-cache or login measurement. Browser module/HTTP caches may already be warm. Local snapshot latency excludes Neon round trips.

| Page | First in sequence ms | Repeated ms |
| --- | ---: | ---: |
| dashboard | 159.5 | 162.1 |
| businesses | 162.4 | 158.1 |
| locations | 162 | 162.9 |
| reviews | 162.9 | 163.7 |
| ai-assistant | 163.5 | 162 |
| posts | 185.6 | 180.8 |
| media | 165.9 | 159.6 |
| analytics | 171.5 | 156.1 |
| notifications | 156.6 | 161.3 |
| users | 161.5 | 165.2 |
| settings | 159.6 | 161.1 |

Evidence: performance/navigation-with-redis.json (request durations and actual X-Read-Cache headers) and performance/navigation-before-redis.json (cache-off baseline). Final sequence observed 27 HTTP HIT responses. Repeated Dashboard, Businesses, Locations, Reviews, AI Assistant and Settings use cache hits for eligible reads; Posts/Media reuse cached overview/location metadata but their main datasets remain outside the cache. Analytics, Notifications and Users remain outside the opt-in whitelist. Every HIT still queries current authentication/authorization; no claim of zero database calls is made.

**Remaining limitation:** this does not achieve immediate frontend cached rendering across all pages. Brief content-area loading indicators were observed on repeated Businesses, Locations, Reviews, AI Assistant, Posts, Analytics, Notifications and Settings while current access/data resolves. Header/sidebar never disappeared. These are real request waits, not confirmed artificial delays; removing them by displaying old data would reintroduce the prohibited authorization weakness. Media, Users and Dashboard had no recognized loading-label flash (skeletons are not included in this detector). No claim that all-page nonblocking caching is complete. Additional authorization-aware client/server cache protocol would be needed to satisfy immediate cached rendering safely.

Both backend and frontend production builds passed after the date/cache fixes. No Neon records modified, Google synchronization executed, provider publishing, migrations, commits, push or deployment. The running backend continues to use the isolated local snapshot.

## Puma removal inspection — awaiting scope clarification

Local snapshot identified Puma as f9c38f64-e957-47a4-a6cc-291fa2073f3b, slug puma, type AGENCY, status SUSPENDED, created 2026-12-06T22:25:31.557Z. ORGANIZATION_CREATED audit confirms manual creation; subsequent GOOGLE_CONNECTION_ESTABLISHED and GOOGLE_CONNECTION_SYNCED events prove it later acquired synchronized Google records. It cannot be described as an unsynced empty test business. Associated local records: 1 GoogleConnection, 1 GoogleAccount, 2 Location, 3 Review, 214 BusinessPost, 10 BusinessMedia, 462 LocationPerformance, 1 OrganizationMembership, 6 Notification, 18 SyncJob, 3 UsageRecord, 35 AuditLog. Full per-table counts and location IDs: performance/puma-local-inspection.json.

No deletion or status change performed: hard removal conflicts with the explicit requirement to preserve Google accounts, locations and reviews. Existing ARCHIVED status is still included in business list/dashboard queries, so changing that field alone would not meet requested hiding. Asked whether to implement reversible local hiding/archiving preserving associations. Neon remains untouched; exact remote counts would require a fresh read-only comparison before any proposed Neon action. No cache invalidation necessary yet because data is unchanged. Previous authenticated review and eleven-page verification remains valid; post-removal verification awaits a valid removal choice.
