# Meridian GBP consolidated fixes

18 December 2026 · Working tree only

## Results

- **Theme** — Replaced fixed application colors with semantic tokens across admin, tenant, authentication, navigation and shared controls. Adjusted text, placeholders, input boundaries, focus rings, selection, status colors, skeletons and chart labels, series and tooltips. Retained light, dark and system selection and existing layouts. The automated contrast checks cover 60 foreground/background pairs per theme at 4.5:1 for text and 3:1 for tested graphical elements and controls. They do not establish WCAG compliance for every rendered state.
- **Reports** — Confirmed Review fields against Prisma and database metadata. The query uses `remoteDeletedAt: null` and filters `googleCreatedAt` by the stored run window. Typed query results replace loose row casts. Monthly keyword data uses intersecting calendar months, so boundary months cannot represent exact daily counts. Execution rechecks creator and location access. History and exports respect current scope. Missing, inaccessible or empty GA4 and Search Console data yields partial results with explanations.
- **Readiness and errors** — Missing tables and columns produce a 503 with migration guidance. Report and ranking schedulers pause for 15 minutes per process on these failures, including enqueue failures. Sanitized diagnostics retain error categories and codes. API responses, stored failures and historical report exports guard against leaking raw queries, stack traces, identifiers and upstream credentials. No historical rows were rewritten.
- **Google** — Fixed a scope check that could be skipped when another request already had a token refresh in flight. Each caller must pass connection and grant checks before sharing the refresh. Retained incremental consent, refresh token handling, existing GBP connections and JWT logic. Restricted discovery and remapping by organization and location, including previous and target locations. Property switching ignores stale responses. Callback state relies on server authorization. Recognized integration errors no longer trigger application session recovery.
- **Ranking** — Project and keyword management remain available without credentials. Both adapters recognize HTTP and response-level failures, including nested DataForSEO task errors. Failed lookups do not count as ranking results. Scheduled checks skip unconfigured or paused providers. The process pauses on invalid credentials until corrected and restarted, for one hour on quota errors and for 15 minutes on unavailability. These pauses are local to each worker.

## Database and development environment

Prisma 7.10.1 validation and generation passed. Read-only migration status against configured Neon reported 21 migrations and **none pending**. A read-only metadata check confirmed the GA4 and Search Console property tables, location keyword table, report definitions and runs, ranking projects, keywords, tasks and results, and Review fields. Relevant migrations include review remote reconciliation and Phase 3B through 3E. The previously missing ReportDefinition and RankingProject tables exist on this connection. If another worker still reports missing tables, verify its target database and schema against migration status. No migrations, resets or data writes were performed.

The frontend on port 3001 targets localhost port 5001 under `/api/v1`. The listener on 5001 was the project backend. The prior QA port collision was resolved independently. Use request interception or bind temporary mocks to loopback port 0 and use the assigned port. Reserve 3001 and 5001 for development. No QA listener was started.

## External configuration

Use the existing Google OAuth web client. Register the exact `GOOGLE_REDIRECT_URI` including the backend route `/api/v1/google/callback`. Configure consent, test users or verification as applicable. The connecting account needs access to each selected property. Reconnect through the existing integration to grant missing scopes.

| Integration | Google Cloud services | OAuth scopes |
| --- | --- | --- |
| Existing [Google Business Profile and identity](https://developers.google.com/identity/protocols/oauth2/scopes) | `mybusinessaccountmanagement.googleapis.com`, `mybusinessbusinessinformation.googleapis.com`, `mybusiness.googleapis.com` for v4 reviews, `businessprofileperformance.googleapis.com`, `mybusinessnotifications.googleapis.com` for notifications | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/business.manage` |
| GA4 [Admin](https://developers.google.com/analytics/devguides/config/admin/v1/rest) and [Data](https://developers.google.com/analytics/devguides/reporting/data/v1/rest) APIs | `analyticsadmin.googleapis.com`, `analyticsdata.googleapis.com` | `https://www.googleapis.com/auth/analytics.readonly` |
| [Search Console](https://developers.google.com/webmaster-tools/v1/how-tos/authorizing) | `searchconsole.googleapis.com` with the existing `www.googleapis.com/webmasters/v3` endpoint | `https://www.googleapis.com/auth/webmasters.readonly` |

Ranking credentials were absent locally. For [DataForSEO](https://docs.dataforseo.com/v3/appendix/errors/) set server-only `RANKING_PROVIDER=dataforseo`, `DATAFORSEO_LOGIN` and `DATAFORSEO_PASSWORD`. For [SerpApi](https://serpapi.com/api-status-and-error-codes) use `RANKING_PROVIDER=serpapi` and `SERPAPI_API_KEY`. Optional limits are `RANKING_MAX_PROJECTS_PER_ORG` and `RANKING_MAX_KEYWORDS_PER_PROJECT`. Only the example configuration changed.

## Verification

| Check | Result |
| --- | --- |
| Prisma validate, generate and migrate status | Passed, schema current |
| Backend production build | Passed |
| Vitest affected suites | 78 passed across 10 files |
| Frontend TypeScript build check, production build and ESLint | Passed |
| Frontend Node tests | 14 passed |
| git diff --check | Passed |

Backend coverage includes GBP, Reviews, GA4, Search Console and combined reports, CSV and PDF output, custom periods, scheduled failure and manual retry after simulated lock expiry, revoked access, tenant isolation, schema readiness, sanitized errors, provider failures and unconfigured management. Google tests cover grant isolation, discovery, mapping, refresh and error handling. Frontend tests include contrast and integration error classification.

External services and queued workflows were tested with fixtures. Live consent, real property data, provider accounts, deployed workers and comprehensive visual and keyboard QA remain unverified. No paid requests, publishing, external configuration changes, deployment or Git commit.

## Changed files

Paths are grouped by directory for this task only. The working tree already contained other changes. Prisma generation also refreshed the generated client under `server/src/generated/prisma/`.

- `frontend/src/` — `App.tsx`, `index.css`

- `frontend/src/api/` — `client.ts`, `google-errors.ts`

- `frontend/src/components/auth/` — `GoogleSignInSection.tsx`, `RouteGuards.tsx`

- `frontend/src/components/google/` — `ContinueWithGoogleButton.tsx`

- `frontend/src/components/layout/` — `AuthLayout.tsx`, `CommandPalette.tsx`, `CreateOrganizationModal.tsx`, `PlatformAdminShell.tsx`, `TenantShell.tsx`, `UnifiedShell.tsx`

- `frontend/src/components/notifications/` — `NotificationBell.tsx`, `NotificationPreferences.tsx`

- `frontend/src/components/platform/` — `BusinessFormModal.tsx`, `BusinessLocationSelector.tsx`, `PermissionBuilderMatrix.tsx`

- `frontend/src/components/ui/` — `Alert.tsx`, `ConfirmDialog.tsx`, `ErrorState.tsx`, `Input.tsx`, `LoadingState.tsx`, `Toast.tsx`

- `frontend/src/pages/` — `ForceChangePasswordPage.tsx`

- `frontend/src/pages/auth/` — `ForgotPasswordPage.tsx`, `GoogleAuthCallbackPage.tsx`, `LoginPage.tsx`, `RegisterPage.tsx`, `TeamLoginPage.tsx`

- `frontend/src/pages/automation/` — `ApprovalQueuePage.tsx`, `AutomationOverviewPage.tsx`, `AutomationSettingsPage.tsx`, `AutomationTrendChart.tsx`, `PublishingHistoryPage.tsx`

- `frontend/src/pages/ga4/` — `WebsiteAnalyticsPage.tsx`

- `frontend/src/pages/platform/` — `GoogleAccountsPage.tsx`, `PlatformActivityPage.tsx`, `PlatformBusinessDetailPage.tsx`, `PlatformDashboardPage.tsx`, `PlatformOrganizationsPage.tsx`, `PlatformPlansPage.tsx`, `PlatformSubscriptionsPage.tsx`, `PlatformUserManagementPage.tsx`, `PostsStudio.tsx`, `posts-studio.css`

- `frontend/src/pages/ranking/` — `RankingPage.tsx`

- `frontend/src/pages/reports/` — `ReportsPage.tsx`

- `frontend/src/pages/search-console/` — `SearchConsolePage.tsx`

- `frontend/src/pages/tenant/` — `AdvancedAnalyticsPage.tsx`, `AnalyticsCharts.tsx`, `AnalyticsPage.tsx`, `ClientsPage.tsx`, `DashboardPage.tsx`, `LocationsPage.tsx`, `NotificationCenterPage.tsx`, `RatingChart.tsx`, `SettingsPage.tsx`, `SubscriptionPage.tsx`, `TeamPage.tsx`

- `frontend/src/types/` — `ranking.ts`

- `frontend/tests/` — `google-errors.test.ts`, `theme-contrast.test.ts`

- `server/` — `.env.example`

- `server/src/common/filters/` — `all-exceptions.filter.ts`

- `server/src/common/utils/` — `module-errors.spec.ts`, `module-errors.ts`

- `server/src/ga4/` — `ga4-api-client.service.ts`, `ga4.service.ts`, `ga4.spec.ts`, `ga4.types.ts`

- `server/src/google/` — `google-oauth.service.ts`

- `server/src/ranking/providers/` — `dataforseo-ranking.adapter.ts`, `provider-error.ts`, `ranking-provider.interface.ts`, `ranking-provider.registry.ts`, `serpapi-ranking.adapter.ts`

- `server/src/ranking/` — `ranking.processor.ts`, `ranking.service.ts`, `ranking.spec.ts`

- `server/src/reports/` — `reports.processor.ts`, `reports.service.ts`, `reports.spec.ts`

- `server/src/search-console/` — `search-console-api-client.service.ts`, `search-console.service.ts`, `search-console.spec.ts`, `search-console.types.ts`
