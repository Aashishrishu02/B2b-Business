# Meridian GBP frontend modernization · Phase 1

18 December 2026 · Base `4dd4aa4` · `feature/module-7-automation`

The biggest measured improvement was returning to a recently visited tenant Locations page. It reused the exact authorized result, issued zero reads and showed the content in a median of 11 ms. A first visit still waits for accounts and locations. Platform Reviews also displayed warm content in 11 ms while separately checking the live publishing controls.

All implementation and test changes are in `frontend/`. No dependencies, legacy file deletions, backend changes, environment changes, production database operations, commits or pushes were made. The browser used simulated API responses and the server checks used isolated test fixtures.

## Measurements

The same Chrome instance exercised local production builds of the starting revision and the edited tree. Each build had three tenant runs and three platform runs in new tabs. Times below are medians in milliseconds. The tenant fixture had no rating data, the platform fixture had two businesses and an emergency stop, and the review list was empty.

| Measurement | Before | After | Interpretation |
| --- | ---: | ---: | --- |
| Tenant Dashboard initial JavaScript | 901,775 B | 478,871 B | 422,904 fewer raw bytes, down 46.9% |
| Dashboard to Locations, first visit | 255 ms | 216 ms | 39 ms faster in the fixture |
| First Locations API reads | 5 | 2 | Only accounts and locations remained |
| Return to Locations | 209 ms | 11 ms | 198 ms faster, down 94.7% |
| Return Locations API reads | 5 | 0 | Reused all five results |
| Tenant scenario API calls | 19 | 11 | Down 42.1% including session and dashboard |
| Platform Locations initial JavaScript | 499,323 B | 499,408 B | 85 bytes larger |
| Locations to Reviews, first visit | 211 ms | 216 ms | Within measurement noise |
| First Reviews API reads | 2 | 2 | Reviews and current publishing controls |
| Return to Reviews | 30 ms | 11 ms | Both warm, small sample |
| Return Reviews API reads | 0 | 1 | Current publishing decision requested, zero review list reads |
| Platform scenario API calls | 9 | 10 | Includes switching to the second business |
| API reads on link hover | 0 | 0 | Tenant Locations now loads route code on intent |
| Vite entry, raw / gzip | 434.73 / 138.40 kB | 434.16 / 138.60 kB | Entry gzip grew by 0.20 kB |

The 422.74 kB chart dependency (120.20 kB gzip) is still available on demand. Loading it only for charts accounts for almost all the tenant startup saving. A populated dashboard with ratings can still request it. The combined TypeScript and Vite build took 4.092 s before and 3.686 s after, one local sample each. Build times vary with disk and compiler caches.

### Timing samples

| Interaction | Before, ms | After, ms |
| --- | --- | --- |
| Tenant first | 255, 247, 256 | 220, 216, 212 |
| Tenant return | 211, 208, 209 | 11, 10, 12 |
| Platform first | 211, 214, 208 | 205, 216, 218 |
| Platform return | 12, 30, 32 | 7, 12, 11 |

[Browser harness](tests/phase1-navigation.mjs) intercepts page requests through Chrome DevTools. Static files come from the selected local build with 30 ms simulated delay, and API fixtures use a 180 ms delay. The first click follows 180 ms of hover. Initial JavaScript is the sum of uncompressed JS request bodies through the first expected content plus 100 ms. Click timing ends when the expected text appears in the main area, including DevTools overhead and polling at roughly 20 ms intervals. Return request counts include a further 280 ms observation window. Counts exclude preflight requests. The quick runs use the same paths for both builds. Extended error and authentication cases are separate.

These results describe UI responsiveness under controlled delays. They do not measure production latency, real network transfer, Google API throughput, Core Web Vitals or React commit counts. Small differences, especially below one sampling interval, should be treated as noise.

## What changed

### Navigation and rendering

- [Workspace route imports](src/workspace-routes.ts) share import promises with React lazy loading. Visible links, business tabs and command palette entries warm code on pointer, focus or touch intent where supported. Offline and data-saving connections skip speculative loads. Hover does not run application API calls.
- [UnifiedShell](src/components/layout/UnifiedShell.tsx) keeps navigation and the header mounted during route loading. Suspense replaces only the content area. Initial session verification still blocks protected content. The command palette and its item preparation wait until the palette is opened.
- [Loading states](src/components/ui/LoadingState.tsx) provide responsive page, card and table skeletons with accessible status text. Press and selection feedback respect reduced motion. The tenant rating chart and automation trend chart load separately. The existing analytics chart split remains in place.
- The tenant and platform providers expose smaller session contexts for route guards and mode switches. Memoized values and callbacks reduce updates caused by unrelated loading, error, portfolio or selection state. Unchanged business selections skip redundant work. Request generations reject late workspace or portfolio results.

### Read reuse and isolation

- [Query cache](src/lib/query-cache.ts) uses a per-session generation, stable keys for filters, and a 250-entry least-recently-used limit for query results. A scope change clears private queries, pending read references and cached thumbnail URLs. Late responses cannot restore cleared cache entries, including after switching away and back. Business, location, mode, filters and pagination are part of each relevant query identity.
- [Shared query hook](src/hooks/useAsyncQuery.ts) distinguishes initial loading from background refresh. Exact matches remain visible during refresh and on transient failure. A different query key hides the old result immediately. The default freshness window is 20 seconds and Google job lists use 10 seconds. Mount, returning to a visible tab, reconnecting, invalidation and manual refresh can trigger reads. Existing job and dashboard polling remain active.
- [Authenticated clients](src/api/client.ts) share equivalent in-flight GETs per client using normalized URL, request headers, response type and timeout. Callers retain their own Axios configuration and error handling. Forced refresh joins a pending identical read. Writes, auth flows and blob downloads stay independent. Successful writes mark cached results stale. Targeted invalidation detaches matching reads.
- Concurrent 401s share token renewal. A delayed 401 for the just-renewed token can use its replacement. A changed session prevents replay under unrelated credentials. Forbidden responses and failed authorization after retry clear private query data and display a verification prompt in the workspace.
- The active session determines the authorization scope, including mode, user, role, grants and tenant membership or platform assignments. Business switches remount the scoped content. Direct business links discard a previous business’s location filter. Policy editors, studio state, confirmations and pending detail reads are isolated by their relevant identifiers.

### Pages, Google synchronization and publishing

- [Shared Google reads](src/hooks/useGoogleWorkspace.ts) reuse eligible status, connections, clients and job data between Dashboard and Locations. Accounts and retention information are independent of location search. Active Google synchronization continues to poll and refresh affected views on completion.
- [Business locations](src/hooks/useBusinessLocations.ts) shares the unfiltered authorized list across relevant pages. Platform portfolio pages remain distinct from the full location list. Search waits 220 ms for typing to pause on the updated server-filtered views.
- Reviews, analytics, user and role management, automation overview, approval queue, publishing history, policy editing and content studios use more specific query keys or independent requests. Manual analytics refresh sends the explicit refresh flag only when requested. Media filters reuse brand and provider settings, preserve local edits and ignore obsolete library reads.
- Review publishing controls, studio permissions and other live decisions are checked separately from cached content. A cached media list cannot enable photo publishing. The full library still needs a fresh GET because the server returns the publishing decision with that response. Emergency stops, approval checks, confirmation steps and backend enforcement remain in place. No Google synchronization, reply, post, upload, deletion or live publishing operation was executed during verification.

## Verification

| Check | Result |
| --- | --- |
| Frontend TypeScript and Vite production build | Passed |
| Frontend ESLint | Passed with zero warnings |
| Node frontend tests | 11 passed, including 9 new cache tests and 2 existing AI polling tests |
| Targeted server tests | 62 passed across 7 files |
| Chrome production-build scenarios | Tenant and platform passed with no captured JavaScript exceptions |
| Whitespace check | `git diff --check` passed |

[Cache tests](tests/query-cache.test.ts) cover absent authorization, stable keys, scope changes, forced read sharing, failed revalidation, invalidation during a request, write invalidation, thumbnail separation and bounded eviction.

The extended browser run verified a stable header, no document overflow at 390 × 844 on tenant Locations, one read for four fast search edits, one refresh POST for concurrent and delayed 401s, and denial of a tenant request to open platform Users. Platform checks exercised two businesses and a direct link while a different location was selected. They covered Posts, Media, Approval Queue, Publishing History and Automation Overview, including a populated lazy chart. Media search sent only the filtered library read. Additional checks verified stale revalidation after tab visibility changed, retained data after a simulated 503, removal of the displayed business data after a 403, and the emergency stop on Reviews.

### Repeat locally

Use Node 24 with the installed project dependencies. These commands start in the repository root.

```sh
(cd frontend && npm run build && npm run lint && node --test tests/*.test.ts)
(cd server && npm test -- \
  src/automation/approval-queue.service.spec.ts \
  src/automation/review-processing.service.spec.ts \
  src/automation/reply-publishing.service.spec.ts \
  src/automation/automation-settings.service.spec.ts \
  src/google/google-sync-health.util.spec.ts \
  src/permissions/permissions.service.spec.ts \
  src/permissions/permission-combinations.phase1b.spec.ts)
git diff --check
```

For the optional browser run, launch a separate local Chrome with a temporary profile and a loopback debugging port. Use a free port on the machine. The example uses 9222. Close that instance after the checks. The harness creates test tabs and seeds fixture storage at the intercepted localhost origin.

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --no-first-run --no-default-browser-check \
  --disable-background-networking --disable-sync --remote-debugging-port=9222 \
  --user-data-dir="$(mktemp -d)" about:blank
```

In a second terminal at the repository root, run the extended checks and three timing samples.

```sh
node frontend/tests/phase1-navigation.mjs 9222 frontend/dist
node frontend/tests/phase1-navigation.mjs 9222 frontend/dist --quick
```

To compare an archived baseline build, pass its dist directory with `--baseline --quick`. The baseline used here was built from the clean starting tree before edits.

## Remaining work and tradeoffs

1. **Cold data still costs a round trip.** Code prefetch never speculates on private reads. First visits and new filters can show a skeleton. Warm visits are fastest while their exact results remain fresh.
2. **Publishing safety adds deliberate reads.** Platform Reviews now adds one live control read on return. Sensitive actions should remain disabled while their decision is unavailable. Media could avoid its full library read if a future API exposes a separate lightweight decision.
3. **The cache is in memory.** A hard browser reload or new tab starts fresh. In-app refresh keeps eligible results visible. A permission change becomes known through updated session data or an authorization failure. There is no new push channel for remote revocations. The verification panel requires reloading after a terminal denial.
4. **Invalidation is conservative.** Successful writes can cause unrelated views to revalidate on the next visit. Shared GETs may finish after a caller navigates away. Large accounts, long thumbnail-heavy sessions and rapid writes still warrant profiling.
5. **Validation is limited to local fixtures and selected tests.** The entire role matrix, populated large portfolios, every editor and real Google OAuth, sync and publishing flows were outside this run. Before release, verify these in an isolated staging workspace with outbound publishing disabled, then profile real user timings and React commits on mobile and desktop.
