import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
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

  return <Outlet />;
}

export function PublicOnlyTenantRoute() {
  const { user, isInitialized } = useAuth();

  if (!isInitialized) {
    return <LoadingState fullScreen label="Loading..." />;
  }

  if (user) {
    return <Navigate to="/dashboard" replace />;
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

  return <Outlet />;
}

export function PublicOnlyPlatformRoute() {
  const { admin, isInitialized } = usePlatformAuth();

  if (!isInitialized) {
    return <LoadingState fullScreen label="Loading..." />;
  }

  if (admin) {
    return <Navigate to="/platform-admin/dashboard" replace />;
  }

  return <Outlet />;
}
