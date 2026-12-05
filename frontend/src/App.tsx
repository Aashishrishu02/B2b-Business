import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import {
  ProtectedPlatformRoute,
  ProtectedTenantRoute,
  PublicOnlyPlatformRoute,
  PublicOnlyTenantRoute,
} from './components/auth/RouteGuards';
import { PlatformAdminShell } from './components/layout/PlatformAdminShell';
import { TenantShell } from './components/layout/TenantShell';
import { Button } from './components/ui/Button';
import { AuthProvider } from './contexts/AuthProvider';
import { PlatformAuthProvider } from './contexts/PlatformAuthProvider';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterPage } from './pages/auth/RegisterPage';
import { PlatformDashboardPage } from './pages/platform/PlatformDashboardPage';
import { PlatformLoginPage } from './pages/platform/PlatformLoginPage';
import { PlatformOrganizationsPage } from './pages/platform/PlatformOrganizationsPage';
import { PlatformPlansPage } from './pages/platform/PlatformPlansPage';
import { PlatformSubscriptionsPage } from './pages/platform/PlatformSubscriptionsPage';
import { HomePage } from './pages/public/HomePage';
import { AiAssistantPage } from './pages/tenant/AiAssistantPage';
import { AnalyticsPage } from './pages/tenant/AnalyticsPage';
import { ClientsPage } from './pages/tenant/ClientsPage';
import { DashboardPage } from './pages/tenant/DashboardPage';
import { LocationsPage } from './pages/tenant/LocationsPage';
import { ReviewsPage } from './pages/tenant/ReviewsPage';
import { SettingsPage } from './pages/tenant/SettingsPage';
import { SubscriptionPage } from './pages/tenant/SubscriptionPage';
import { TeamPage } from './pages/tenant/TeamPage';

function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F6F2] px-4 text-center">
      <p className="text-xs font-semibold uppercase tracking-wider text-[#646973]">
        404
      </p>
      <h1 className="mt-2 text-2xl font-semibold text-[#17191E]">
        Page not found
      </h1>
      <p className="mt-1 text-sm text-[#646973]">
        The route you requested does not exist.
      </p>
      <Link to="/dashboard" className="mt-5">
        <Button>Go to Dashboard</Button>
      </Link>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <PlatformAuthProvider>
          <Routes>
            {/* Public Tenant Auth Routes */}
            <Route element={<PublicOnlyTenantRoute />}>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            </Route>

            {/* Protected Tenant Application Routes */}
            <Route element={<ProtectedTenantRoute />}>
              <Route element={<TenantShell />}>
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/clients" element={<ClientsPage />} />
                <Route path="/locations" element={<LocationsPage />} />
                <Route path="/reviews" element={<ReviewsPage />} />
                <Route path="/ai-assistant" element={<AiAssistantPage />} />
                <Route path="/analytics" element={<AnalyticsPage />} />
                <Route path="/subscription" element={<SubscriptionPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/settings/team" element={<TeamPage />} />
              </Route>
            </Route>

            {/* Public Platform Admin Auth */}
            <Route element={<PublicOnlyPlatformRoute />}>
              <Route
                path="/platform-admin/login"
                element={<PlatformLoginPage />}
              />
            </Route>

            {/* Protected Platform Admin Routes */}
            <Route element={<ProtectedPlatformRoute />}>
              <Route element={<PlatformAdminShell />}>
                <Route
                  path="/platform-admin/dashboard"
                  element={<PlatformDashboardPage />}
                />
                <Route
                  path="/platform-admin/organizations"
                  element={<PlatformOrganizationsPage />}
                />
                <Route
                  path="/platform-admin/plans"
                  element={<PlatformPlansPage />}
                />
                <Route
                  path="/platform-admin/subscriptions"
                  element={<PlatformSubscriptionsPage />}
                />
              </Route>
            </Route>

            <Route path="/" element={<HomePage />} />
            <Route
              path="/platform-admin"
              element={<Navigate to="/platform-admin/dashboard" replace />}
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </PlatformAuthProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
