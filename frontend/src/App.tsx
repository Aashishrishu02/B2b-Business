import { lazy, Suspense } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import {
  ForceChangePasswordGuard,
  ProtectedUnifiedRoute,
  PublicOnlyTeamRoute,
  RequirePlatformPermission,
  RequireUnifiedPermission,
} from './components/auth/RouteGuards';
import { ButtonLink } from './components/ui/Button';
import { LoadingState } from './components/ui/LoadingState';
import { ToastProvider } from './components/ui/Toast';
import { ThemeProvider } from './contexts/ThemeProvider';
import { PERMISSION_KEYS } from './constants/permissions';
import { useTenantSession } from './contexts/auth-context';
import { AuthProvider } from './contexts/AuthProvider';
import { PlatformAuthProvider } from './contexts/PlatformAuthProvider';
import { usePlatformSession } from './contexts/platform-auth-context';
import { platformTokenStorage, tenantTokenStorage } from './api/client';
import { loadable } from './lib/loadable';

import {
  GoogleAccountsPage,
  PlatformActivityPage,
  PlatformBusinessDetailPage,
  PlatformBusinessTabPage,
  PlatformDashboardPage,
  PlatformOrganizationsPage,
  PlatformUserManagementPage,
  PlatformAiAssistantPage,
  AiAssistantPage,
  DashboardPage,
  LocationsPage,
  ReviewsPage,
  SettingsPage,
  AutomationSettingsPage,
  AutomationOverviewPage,
  ApprovalQueuePage,
  PublishingHistoryPage,
  NotificationCenterPage,
  NotificationSettingsPage,
  AdvancedAnalyticsPage,
  WebsiteAnalyticsPage,
  SearchConsolePage,
  InstagramIntegrationsPage,
  ReportsPage,
  RankingPage,
  SubscriptionPage,
  PlatformPlansPage,
  PlatformSubscriptionsPage,
  MediaStudio,
  PostsStudio,
} from './workspace-routes';

// The authenticated shell (navigation, notifications, command palette wiring) is only
// needed behind login, so keep it out of the public home/login entry bundle.
const UnifiedShell = loadable(() =>
  import('./components/layout/UnifiedShell').then((m) => ({
    default: m.UnifiedShell,
  })),
);
// Returning signed-in users fetch the shell in parallel with session verification;
// once loaded it renders synchronously (no extra Suspense reveal delay).
if (
  typeof window !== 'undefined' &&
  (tenantTokenStorage.getAccessToken() || platformTokenStorage.getAccessToken())
) {
  void UnifiedShell.preload();
}

const GoogleAuthCallbackPage = lazy(() =>
  import('./pages/auth/GoogleAuthCallbackPage').then((m) => ({
    default: m.GoogleAuthCallbackPage,
  })),
);
const TeamLoginPage = lazy(() =>
  import('./pages/auth/TeamLoginPage').then((m) => ({
    default: m.TeamLoginPage,
  })),
);
const HomePage = lazy(() =>
  import('./pages/public/HomePage').then((m) => ({
    default: m.HomePage,
  })),
);
const ForceChangePasswordPage = lazy(() =>
  import('./pages/ForceChangePasswordPage').then((m) => ({
    default: m.ForceChangePasswordPage,
  })),
);

function UnifiedPostsSwitch({ media = false }: { media?: boolean }) {
  const { admin } = usePlatformSession();
  const { activeOrg } = useTenantSession();
  if (admin) return <PlatformBusinessTabPage tab={media ? 'media' : 'posts'} />;
  if (!activeOrg) return <p>Select a workspace to open Content Studio.</p>;
  const Studio = media ? MediaStudio : PostsStudio;
  return <Studio key={activeOrg.organization.id} businessId={activeOrg.organization.id} tenant />;
}

function UnifiedDashboardSwitch() {
  const { admin } = usePlatformSession();
  return admin ? <PlatformDashboardPage /> : <DashboardPage />;
}

function UnifiedLocationsSwitch() {
  const { admin } = usePlatformSession();
  return admin ? (
    <PlatformBusinessTabPage tab="locations" />
  ) : (
    <LocationsPage />
  );
}

function UnifiedReviewsSwitch() {
  const { admin } = usePlatformSession();
  return admin ? <PlatformBusinessTabPage tab="reviews" /> : <ReviewsPage />;
}

function UnifiedSubscriptionSwitch() {
  const { admin } = usePlatformSession();
  return admin ? <Navigate to="/subscriptions" replace /> : <SubscriptionPage />;
}

function UnifiedAiAssistantSwitch() {
  const { admin } = usePlatformSession();
  return admin ? <PlatformAiAssistantPage /> : <AiAssistantPage />;
}

function UnifiedAnalyticsSwitch(){return <AdvancedAnalyticsPage/>;}

function UnifiedSettingsSwitch() {
  const { admin } = usePlatformSession();
  return <><div className="mb-3"><Link to="/settings/notifications" className="text-xs font-medium text-primary-ink hover:underline">Notification preferences →</Link></div>{admin ? <PlatformBusinessTabPage tab="settings" /> : <SettingsPage />}</>;
}

function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 text-center">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted">
        404
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-ink">
        Page not found
      </h1>
      <p className="mt-1 text-sm text-muted">
        The route you requested does not exist.
      </p>
      <ButtonLink to="/" className="mt-5">Return Home</ButtonLink>
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <PlatformAuthProvider>
            <Suspense fallback={<LoadingState fullScreen label="Loading workspace..." />}>
              <Routes>
                {/* Public Homepage & Google OAuth Callback */}
                <Route path="/" element={<HomePage />} />
                <Route path="/auth/google-callback" element={<GoogleAuthCallbackPage />} />

                {/* Minimal Internal Employee Login */}
                <Route element={<PublicOnlyTeamRoute />}>
                  <Route path="/team-login" element={<TeamLoginPage />} />
                </Route>
                <Route path="/forgot-password" element={<Navigate to="/team-login" replace />} />

                {/* Disabled Customer SaaS / Separate Portal Auth Redirects */}
                <Route path="/register" element={<Navigate to="/" replace />} />
                <Route path="/login" element={<Navigate to="/team-login" replace />} />
                <Route path="/platform-admin/login" element={<Navigate to="/team-login" replace />} />

                {/* Forced password change route (outside UnifiedShell to isolate restricted sessions) */}
                <Route
                  path="/force-change-password"
                  element={
                    <ForceChangePasswordGuard>
                      {(mode) => <ForceChangePasswordPage mode={mode} />}
                    </ForceChangePasswordGuard>
                  }
                />

                {/* Unified Internal Platform Shell (Super Admin & Internal Employees) */}
                <Route element={<ProtectedUnifiedRoute />}>
                  <Route
                    path="/platform-admin/change-password"
                    element={
                      <ForceChangePasswordGuard>
                        {(mode) => <ForceChangePasswordPage mode={mode} />}
                      </ForceChangePasswordGuard>
                    }
                  />

                  <Route element={<UnifiedShell />}>
 <Route element={<RequireUnifiedPermission permission={PERMISSION_KEYS.NOTIFICATIONS_VIEW}/>}><Route path="/notifications" element={<NotificationCenterPage/>}/></Route>
 <Route element={<RequireUnifiedPermission permission={PERMISSION_KEYS.NOTIFICATIONS_PREFERENCES}/>}><Route path="/settings/notifications" element={<NotificationSettingsPage/>}/></Route>
                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.DASHBOARD_VIEW}
                        />
                      }
                    >
                      <Route path="/dashboard" element={<UnifiedDashboardSwitch />} />
                    </Route>

                    <Route
                      element={
                        <RequirePlatformPermission
                          permission={PERMISSION_KEYS.BUSINESSES_VIEW}
                        />
                      }
                    >
                      <Route path="/businesses" element={<PlatformOrganizationsPage />} />
                      <Route
                        path="/businesses/:businessId"
                        element={<PlatformBusinessDetailPage />}
                      />
                    </Route>

                    <Route
                      element={
                        <RequirePlatformPermission
                          permission={PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS}
                        />
                      }
                    >
                      <Route path="/google-accounts" element={<GoogleAccountsPage />} />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.LOCATIONS_VIEW}
                        />
                      }
                    >
                      <Route path="/locations" element={<UnifiedLocationsSwitch />} />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.REVIEWS_VIEW}
                        />
                      }
                    >
                      <Route path="/reviews" element={<UnifiedReviewsSwitch />} />
                      <Route path="/approval-queue" element={<ApprovalQueuePage />} />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.AUTOMATION_VIEW_LOGS}
                        />
                      }
                    >
                      <Route
                        path="/publishing-history"
                        element={<PublishingHistoryPage />}
                      />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission permission={PERMISSION_KEYS.AI_VIEW} />
                      }
                    >
                      <Route path="/ai-assistant" element={<UnifiedAiAssistantSwitch />} />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.AUTOMATION_VIEW}
                        />
                      }
                    >
                      <Route
                        path="/automation-overview"
                        element={<AutomationOverviewPage />}
                      />
                      <Route path="/automation" element={<AutomationSettingsPage />} />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.POSTS_VIEW}
                        />
                      }
                    >
                      <Route
                        path="/posts"
                        element={<UnifiedPostsSwitch />}
                      />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.MEDIA_VIEW}
                        />
                      }
                    >
                      <Route
                        path="/media"
                        element={<UnifiedPostsSwitch media />}
                      />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.ANALYTICS_VIEW}
                        />
                      }
                    >
                      <Route path="/analytics" element={<UnifiedAnalyticsSwitch />} />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.ANALYTICS_GOOGLE}
                        />
                      }
                    >
                      <Route
                        path="/website-analytics"
                        element={<WebsiteAnalyticsPage />}
                      />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.SEARCH_CONSOLE_VIEW}
                        />
                      }
                    >
                      <Route
                        path="/search-console"
                        element={<SearchConsolePage />}
                      />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.INSTAGRAM_VIEW}
                        />
                      }
                    >
                      <Route
                        path="/instagram"
                        element={<InstagramIntegrationsPage />}
                      />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.REPORTS_VIEW}
                        />
                      }
                    >
                      <Route path="/reports" element={<ReportsPage />} />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.RANKING_VIEW}
                        />
                      }
                    >
                      <Route path="/ranking" element={<RankingPage />} />
                    </Route>

                    <Route
                      element={
                        <RequirePlatformPermission
                          permission={PERMISSION_KEYS.TEAM_VIEW}
                        />
                      }
                    >
                      <Route path="/users" element={<PlatformUserManagementPage />} />
                      <Route
                        path="/roles"
                        element={<Navigate to="/users?tab=roles" replace />}
                      />
                    </Route>

                    <Route
                      element={
                        <RequirePlatformPermission
                          permission={PERMISSION_KEYS.DASHBOARD_VIEW}
                        />
                      }
                    >
                      <Route path="/activity" element={<PlatformActivityPage />} />
                    </Route>

                    <Route
                      element={
                        <RequirePlatformPermission
                          permission={PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION}
                        />
                      }
                    >
                      <Route path="/plans" element={<PlatformPlansPage />} />
                      <Route path="/subscriptions" element={<PlatformSubscriptionsPage />} />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION}
                        />
                      }
                    >
                      <Route path="/subscription" element={<UnifiedSubscriptionSwitch />} />
                    </Route>

                    <Route
                      element={
                        <RequireUnifiedPermission
                          permission={PERMISSION_KEYS.SETTINGS_VIEW}
                        />
                      }
                    >
                      <Route path="/settings" element={<UnifiedSettingsSwitch />} />
                    </Route>
                  </Route>
                </Route>

                {/* Legacy Platform Admin Path Redirects */}
                <Route
                  path="/platform-admin"
                  element={<Navigate to="/dashboard" replace />}
                />
                <Route
                  path="/platform-admin/dashboard"
                  element={<Navigate to="/dashboard" replace />}
                />
                <Route
                  path="/platform-admin/organizations"
                  element={<Navigate to="/businesses" replace />}
                />
                <Route
                  path="/platform-admin/settings/users"
                  element={<Navigate to="/users" replace />}
                />
                <Route
                  path="/platform-admin/activity"
                  element={<Navigate to="/activity" replace />}
                />
                <Route
                  path="/platform-admin/plans"
                  element={<Navigate to="/plans" replace />}
                />
                <Route
                  path="/platform-admin/subscriptions"
                  element={<Navigate to="/subscriptions" replace />}
                />
                <Route path="/clients" element={<Navigate to="/businesses" replace />} />
                <Route path="/team" element={<Navigate to="/users" replace />} />

                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </PlatformAuthProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
    </ThemeProvider>
  );
}

export default App;
