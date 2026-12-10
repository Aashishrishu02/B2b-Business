import { ShieldAlert } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  hasPlatformPermission,
  hasTenantPermission,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { Card } from '../ui/Card';
import { LoadingState } from '../ui/LoadingState';

export function ProtectedTenantRoute() {
  const { user, isInitialized } = useAuth();
  const location = useLocation();

  if (!isInitialized) {
    return <LoadingState fullScreen label="Verifying workspace session..." />;
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (user.mustChangePassword && location.pathname !== '/force-change-password') {
    return <Navigate to="/force-change-password" replace />;
  }

  if (!user.mustChangePassword && location.pathname === '/force-change-password') {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

export function PublicOnlyTenantRoute() {
  const { user, isInitialized } = useAuth();

  if (!isInitialized) {
    return <LoadingState fullScreen label="Loading..." />;
  }

  if (user) {
    return (
      <Navigate
        to={user.mustChangePassword ? '/force-change-password' : '/dashboard'}
        replace
      />
    );
  }

  return <Outlet />;
}

export function ProtectedPlatformRoute() {
  const { admin, isInitialized } = usePlatformAuth();
  const location = useLocation();

  if (!isInitialized) {
    return <LoadingState fullScreen label="Verifying platform admin session..." />;
  }

  if (!admin) {
    return (
      <Navigate to="/platform-admin/login" state={{ from: location }} replace />
    );
  }

  if (
    admin.mustChangePassword &&
    location.pathname !== '/platform-admin/change-password'
  ) {
    return <Navigate to="/platform-admin/change-password" replace />;
  }

  if (
    !admin.mustChangePassword &&
    location.pathname === '/platform-admin/change-password'
  ) {
    return <Navigate to="/platform-admin/dashboard" replace />;
  }

  return <Outlet />;
}

export function PublicOnlyPlatformRoute() {
  const { admin, isInitialized } = usePlatformAuth();

  if (!isInitialized) {
    return <LoadingState fullScreen label="Loading..." />;
  }

  if (admin) {
    return (
      <Navigate
        to={
          admin.mustChangePassword
            ? '/platform-admin/change-password'
            : '/platform-admin/dashboard'
        }
        replace
      />
    );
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
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#FEF2F2] text-[#DC2626]">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold tracking-[-0.01em] text-[#17181C]">{title}</h2>
          <p className="mt-1.5 max-w-md text-[13px] text-[#6B7280]">
            Your account does not currently have the required permission to
            access this module. Contact your administrator if you need access
            updated.
          </p>
          <Link
            to={backTo}
            className="mt-5 inline-flex h-9 items-center rounded-[8px] bg-[#5E6AD2] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#505BC0]"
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
  const { activeOrg } = useAuth();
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
  const { admin } = usePlatformAuth();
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
  const { admin, isInitialized: platformInit } = usePlatformAuth();
  const { user, isInitialized: tenantInit } = useAuth();
  const location = useLocation();

  if (!platformInit || !tenantInit) {
    return <LoadingState fullScreen label="Verifying workspace session..." />;
  }

  if (admin) {
    if (
      admin.mustChangePassword &&
      location.pathname !== '/platform-admin/change-password'
    ) {
      return <Navigate to="/platform-admin/change-password" replace />;
    }
    return <Outlet />;
  }

  if (user) {
    if (
      user.mustChangePassword &&
      location.pathname !== '/force-change-password'
    ) {
      return <Navigate to="/force-change-password" replace />;
    }
    return <Outlet />;
  }

  return <Navigate to="/" state={{ from: location }} replace />;
}

export function PublicOnlyTeamRoute() {
  const { admin, isInitialized: platformInit } = usePlatformAuth();
  const { user, isInitialized: tenantInit } = useAuth();

  if (!platformInit || !tenantInit) {
    return <LoadingState fullScreen label="Loading..." />;
  }

  if (admin || user) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

export function RequireUnifiedPermission({
  permission,
}: {
  permission: string | string[];
}) {
  const { admin } = usePlatformAuth();
  const { activeOrg } = useAuth();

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
