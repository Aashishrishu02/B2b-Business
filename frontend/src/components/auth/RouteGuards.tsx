import { type ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  hasPlatformPermission,
  hasTenantPermission,
} from '../../constants/permissions';
import { useTenantSession } from '../../contexts/auth-context';
import { usePlatformSession } from '../../contexts/platform-auth-context';
import { Card } from '../ui/Card';
import { LoadingState } from '../ui/LoadingState';

export function ProtectedTenantRoute() {
  const { user, isInitialized } = useTenantSession();
  const location = useLocation();

  if (!isInitialized) {
    return <LoadingState fullScreen label="Verifying workspace session..." />;
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <Outlet />;
}

export function PublicOnlyTenantRoute() {
  const { user, isInitialized } = useTenantSession();

  if (!isInitialized) {
    return <LoadingState fullScreen label="Loading..." />;
  }

  if (user) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

export function ProtectedPlatformRoute() {
  const { admin, isInitialized } = usePlatformSession();
  const location = useLocation();

  if (!isInitialized) {
    return <LoadingState fullScreen label="Verifying platform admin session..." />;
  }

  if (!admin) {
    return (
      <Navigate to="/platform-admin/login" state={{ from: location }} replace />
    );
  }

  return <Outlet />;
}

export function PublicOnlyPlatformRoute() {
  const { admin, isInitialized } = usePlatformSession();

  if (!isInitialized) {
    return <LoadingState fullScreen label="Loading..." />;
  }

  if (admin) {
    return <Navigate to="/platform-admin/dashboard" replace />;
  }

  return <Outlet />;
}

function AccessDeniedPanel({
  title,
  backTo,
  backLabel,
}: {
  title: string;
  backTo: string;
  backLabel: string;
}) {
  return (
    <div className="mx-auto max-w-xl py-10">
      <Card>
        <div className="flex flex-col items-center py-6 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-danger-bg text-danger-ink">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold tracking-[-0.01em] text-ink">{title}</h2>
          <p className="mt-1.5 max-w-md text-[13px] text-muted">
            Your account does not currently have the required permission to
            access this module. Contact your administrator if you need access
            updated.
          </p>
          <Link
            to={backTo}
            className="mt-5 inline-flex h-9 items-center rounded-[8px] bg-primary px-4 text-[13px] font-medium text-white transition-colors hover:bg-primary-hover"
          >
            {backLabel}
          </Link>
        </div>
      </Card>
    </div>
  );
}

export function RequireTenantPermission({
  permission,
}: {
  permission: string | string[];
}) {
  const { activeOrg } = useTenantSession();
  if (!activeOrg) {
    return <Outlet />;
  }
  const perms = activeOrg.membership.effectivePermissions;
  if (perms && !hasTenantPermission(perms, permission)) {
    return (
      <AccessDeniedPanel
        title="Business Module Access Restricted"
        backTo="/dashboard"
        backLabel="Return to Dashboard"
      />
    );
  }
  return <Outlet />;
}

export function RequirePlatformPermission({
  permission,
}: {
  permission: string | string[];
}) {
  const { admin } = usePlatformSession();
  if (!admin) {
    return (
      <AccessDeniedPanel
        title="Platform Administrator Access Required"
        backTo="/dashboard"
        backLabel="Return to Dashboard"
      />
    );
  }
  if (!hasPlatformPermission(admin, permission)) {
    return (
      <AccessDeniedPanel
        title="Platform Module Access Restricted"
        backTo="/dashboard"
        backLabel="Return to Dashboard"
      />
    );
  }
  return <Outlet />;
}

export function ProtectedUnifiedRoute() {
  const { admin, isInitialized: platformInit } = usePlatformSession();
  const { user, isInitialized: tenantInit } = useTenantSession();
  const location = useLocation();

  if (!platformInit || !tenantInit) {
    return <LoadingState fullScreen label="Verifying workspace session..." />;
  }

  if (admin) {
    if (
      admin.mustChangePassword &&
      location.pathname !== '/force-change-password' &&
      location.pathname !== '/platform-admin/change-password'
    ) {
      return <Navigate to="/force-change-password" replace />;
    }
    return <Outlet />;
  }

  if (user) {
    if (
      user.mustChangePassword &&
      location.pathname !== '/force-change-password' &&
      location.pathname !== '/platform-admin/change-password'
    ) {
      return <Navigate to="/force-change-password" replace />;
    }
    return <Outlet />;
  }

  return <Navigate to="/" state={{ from: location }} replace />;
}

export function PublicOnlyTeamRoute() {
  const { admin, isInitialized: platformInit } = usePlatformSession();
  const { user, isInitialized: tenantInit } = useTenantSession();

  if (!platformInit || !tenantInit) {
    return <LoadingState fullScreen label="Loading..." />;
  }

  if (admin?.mustChangePassword || user?.mustChangePassword) {
    return <Navigate to="/force-change-password" replace />;
  }

  if (admin || user) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

export function ForceChangePasswordGuard({
  children,
}: {
  children: (mode: 'platform' | 'tenant') => ReactNode;
}) {
  const { admin, isInitialized: platformInit } = usePlatformSession();
  const { user, isInitialized: tenantInit } = useTenantSession();

  if (!platformInit || !tenantInit) {
    return <LoadingState fullScreen label="Verifying workspace session..." />;
  }

  if (!admin && !user) {
    return <Navigate to="/team-login" replace />;
  }

  if (admin) {
    if (!admin.mustChangePassword) {
      return <Navigate to="/dashboard" replace />;
    }
    return <>{children('platform')}</>;
  }

  if (user && !user.mustChangePassword) {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children('tenant')}</>;
}

export function RequireUnifiedPermission({
  permission,
}: {
  permission: string | string[];
}) {
  const { admin } = usePlatformSession();
  const { activeOrg } = useTenantSession();

  if (admin) {
    if (!hasPlatformPermission(admin, permission)) {
      return (
        <AccessDeniedPanel
          title="Module Access Restricted"
          backTo="/dashboard"
          backLabel="Return to Dashboard"
        />
      );
    }
    return <Outlet />;
  }

  if (activeOrg) {
    const perms = activeOrg.membership.effectivePermissions;
    if (perms && !hasTenantPermission(perms, permission)) {
      return (
        <AccessDeniedPanel
          title="Module Access Restricted"
          backTo="/dashboard"
          backLabel="Return to Dashboard"
        />
      );
    }
  }

  return <Outlet />;
}
