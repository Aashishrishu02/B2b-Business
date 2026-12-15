



import {useAuth} from './contexts/auth-context';

import { lazy, Suspense } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import {
  ProtectedUnifiedRoute,
  PublicOnlyTeamRoute,
  RequirePlatformPermission,
  RequireUnifiedPermission,
} from './components/auth/RouteGuards';
import { UnifiedShell } from './components/layout/UnifiedShell';
import { Button } from './components/ui/Button';
import { LoadingState } from './components/ui/LoadingState';
import { ToastProvider } from './components/ui/Toast';
import { PERMISSION_KEYS } from './constants/permissions';
import { AuthProvider } from './contexts/AuthProvider';
import { PlatformAuthProvider } from './contexts/PlatformAuthProvider';
import { usePlatformAuth } from './contexts/platform-auth-context';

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

const GoogleAccountsPage = lazy(() =>
  import('./pages/platform/GoogleAccountsPage').then((m) => ({
    default: m.GoogleAccountsPage,
  })),
);
const PlatformActivityPage = lazy(() =>
  import('./pages/platform/PlatformActivityPage').then((m) => ({
    default: m.PlatformActivityPage,
  })),
);
const PlatformBusinessDetailPage = lazy(() =>
  import('./pages/platform/PlatformBusinessDetailPage').then((m) => ({
    default: m.PlatformBusinessDetailPage,
  })),
);
const PlatformBusinessTabPage = lazy(() =>
  import('./pages/platform/PlatformBusinessTabPage').then((m) => ({
    default: m.PlatformBusinessTabPage,
  })),
);
const PlatformDashboardPage = lazy(() =>
  import('./pages/platform/PlatformDashboardPage').then((m) => ({
    default: m.PlatformDashboardPage,
  })),
);
const PlatformOrganizationsPage = lazy(() =>
  import('./pages/platform/PlatformOrganizationsPage').then((m) => ({
    default: m.PlatformOrganizationsPage,
  })),
);
const PlatformUserManagementPage = lazy(() =>
  import('./pages/platform/PlatformUserManagementPage').then((m) => ({
    default: m.PlatformUserManagementPage,
  })),
);
const PlatformAiAssistantPage = lazy(() =>
  import('./pages/platform/PlatformAiAssistantPage').then((m) => ({
    default: m.PlatformAiAssistantPage,
  })),
);
const AiAssistantPage = lazy(() =>
  import('./pages/tenant/AiAssistantPage').then((m) => ({
    default: m.AiAssistantPage,
  })),
);
const DashboardPage = lazy(() =>
  import('./pages/tenant/DashboardPage').then((m) => ({
    default: m.DashboardPage,
  })),
);
const LocationsPage = lazy(() =>
  import('./pages/tenant/LocationsPage').then((m) => ({
    default: m.LocationsPage,
  })),
);
const ReviewsPage = lazy(() =>
  import('./pages/tenant/ReviewsPage').then((m) => ({
    default: m.ReviewsPage,
  })),
);
const SettingsPage = lazy(() =>
  import('./pages/tenant/SettingsPage').then((m) => ({
    default: m.SettingsPage,
  })),
);
const AutomationSettingsPage = lazy(() =>
  import('./pages/automation/AutomationSettingsPage').then((m) => ({
    default: m.AutomationSettingsPage,
  })),
);
const AutomationOverviewPage = lazy(() =>
  import('./pages/automation/AutomationOverviewPage').then((m) => ({
    default: m.AutomationOverviewPage,
  })),
);
const ApprovalQueuePage = lazy(() =>
  import('./pages/automation/ApprovalQueuePage').then((m) => ({
    default: m.ApprovalQueuePage,
  })),
);
const PublishingHistoryPage = lazy(() =>
  import('./pages/automation/PublishingHistoryPage').then((m) => ({
    default: m.PublishingHistoryPage,
  })),
);

function UnifiedPostsSwitch({media=false}:{media?:boolean}){const {admin}=usePlatformAuth();const {activeOrg}=useAuth();return admin?<PlatformBusinessTabPage tab={media?'media':'posts'}/>:activeOrg?(media?<MediaStudio key={activeOrg.organization.id} businessId={activeOrg.organization.id} tenant/>:<PostsStudio key={activeOrg.organization.id} businessId={activeOrg.organization.id} tenant/>):<p>Select a workspace to open Content Studio.</p>;}

function UnifiedDashboardSwitch() {
  const { admin } = usePlatformAuth();
  return admin ? <PlatformDashboardPage /> : <DashboardPage />;
}

function UnifiedLocationsSwitch() {
  const { admin } = usePlatformAuth();
  return admin ? (
    <PlatformBusinessTabPage tab="locations" />
  ) : (
    <LocationsPage />
  );
}

function UnifiedReviewsSwitch() {
  const { admin } = usePlatformAuth();
  return admin ? <PlatformBusinessTabPage tab="reviews" /> : <ReviewsPage />;
}

function UnifiedAiAssistantSwitch() {
  const { admin } = usePlatformAuth();
  return admin ? <PlatformAiAssistantPage /> : <AiAssistantPage />;
}

function UnifiedAnalyticsSwitch(){return <AdvancedAnalyticsPage/>;}

function UnifiedSettingsSwitch() {
  const { admin } = usePlatformAuth();
  return <><div className="mb-3"><Link to="/settings/notifications" className="text-xs font-medium text-[#5E6AD2] hover:underline">Notification preferences →</Link></div>{admin ? <PlatformBusinessTabPage tab="settings" /> : <SettingsPage />}</>;
}

function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8FA] px-4 text-center">
      <p className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
        404
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-[#17181C]">
        Page not found
      </h1>
      <p className="mt-1 text-sm text-[#6B7280]">
        The route you requested does not exist.
      </p>
      <Link to="/" className="mt-5">
        <Button>Return Home</Button>
      </Link>
    </div>
  );
}

export function App() {
  return (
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

                {/* Legacy forced password change routes redirect directly to dashboard */}
                <Route path="/force-change-password" element={<Navigate to="/dashboard" replace />} />

                {/* Unified Internal Platform Shell (Super Admin & Internal Employees) */}
                <Route element={<ProtectedUnifiedRoute />}>
                  <Route
                    path="/platform-admin/change-password"
                    element={<Navigate to="/dashboard" replace />}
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
                <Route path="/subscription" element={<Navigate to="/dashboard" replace />} />
                <Route path="/clients" element={<Navigate to="/businesses" replace />} />
                <Route path="/team" element={<Navigate to="/users" replace />} />

                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </PlatformAuthProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;

const NotificationCenterPage = lazy(() => import('./pages/tenant/NotificationCenterPage').then(m => ({default: m.NotificationCenterPage})));

const NotificationSettingsPage = lazy(() => import('./components/notifications/NotificationPreferences').then(m => ({default: m.NotificationSettingsPage})));

const AdvancedAnalyticsPage = lazy(() => import('./pages/tenant/AdvancedAnalyticsPage').then(m => ({default: m.AdvancedAnalyticsPage})));

const MediaStudio = lazy(() => import('./pages/platform/MediaStudio').then(m => ({default: m.MediaStudio})));

const PostsStudio = lazy(() => import('./pages/platform/PostsStudio').then(m => ({default: m.PostsStudio})));
