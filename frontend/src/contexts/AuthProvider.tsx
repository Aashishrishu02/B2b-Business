import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { authApi, type LoginPayload, type RegisterPayload } from '../api/auth.api';
import {
  registerTenantSessionExpiredHandler,
  tenantTokenStorage,
} from '../api/client';
import { extractApiError } from '../api/errors';
import { organizationsApi } from '../api/organizations.api';
import { usersApi } from '../api/users.api';
import {
  PERMISSION_KEYS,
  hasTenantPermission,
} from '../constants/permissions';
import {
  OrganizationRole,
  type PendingInvitation,
  type UserOrganizationItem,
  type UserProfile,
} from '../types/api';
import { AuthContext, TenantSessionContext, type AuthContextValue } from './auth-context';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [organizations, setOrganizations] = useState<UserOrganizationItem[]>(
    [],
  );
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [invitations, setInvitations] = useState<PendingInvitation[]>([]);
  const [isInitialized, setIsInitialized] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const workspaceVersion = useRef(0);
  const clearState = useCallback(() => {
    workspaceVersion.current++;
    tenantTokenStorage.clearTokens();
    tenantTokenStorage.setActiveOrganizationId(null);
    setUser(null);
    setOrganizations([]);
    setActiveOrgId(null);
    setInvitations([]);
  }, []);

  const loadWorkspace = useCallback(async () => {
    const version = ++workspaceVersion.current;
    const me = await usersApi.getMe();

    if (version !== workspaceVersion.current) return;
    setUser(me);

    if (me.mustChangePassword) {
      setOrganizations([]);
      setInvitations([]);
      setActiveOrgId(null);
      tenantTokenStorage.setActiveOrganizationId(null);
      return;
    }

    const [orgs, pendingInvites] = await Promise.all([
      organizationsApi.listMyOrganizations(),
      organizationsApi.listInvitations(),
    ]);

    if (version !== workspaceVersion.current) return;
    setOrganizations(orgs);
    setInvitations(pendingInvites);

    // Only accept a stored organizationId hint if backend confirms active membership.
    const savedHint = tenantTokenStorage.getActiveOrganizationId();
    const verifiedOrg =
      orgs.find((item) => item.organization.id === savedHint) ??
      orgs[0] ??
      null;

    const nextOrgId = verifiedOrg?.organization.id ?? null;
    setActiveOrgId(nextOrgId);
    tenantTokenStorage.setActiveOrganizationId(nextOrgId);
  }, []);

  useEffect(() => {
    registerTenantSessionExpiredHandler(() => {
      clearState();
    });
  }, [clearState]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      const token = tenantTokenStorage.getAccessToken();
      if (!token) {
        if (active) setIsInitialized(true);
        return;
      }

      setIsLoading(true);
      try {
        await loadWorkspace();
      } catch (err) {
        if (active) {
          clearState();
          setError(extractApiError(err).message);
        }
      } finally {
        if (active) {
          setIsLoading(false);
          setIsInitialized(true);
        }
      }
    };

    void init();
    return () => {
      active = false;
    };
  }, [clearState, loadWorkspace]);

  const login = useCallback(
    async (payload: LoginPayload) => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await authApi.login(payload);
        tenantTokenStorage.setTokens(res.tokens);
        await loadWorkspace();
      } catch (err) {
        const apiErr = extractApiError(err);
        setError(apiErr.message);
        throw apiErr;
      } finally {
        setIsLoading(false);
      }
    },
    [loadWorkspace],
  );

  const register = useCallback(
    async (payload: RegisterPayload) => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await authApi.register(payload);
        tenantTokenStorage.setTokens(res.tokens);
        await loadWorkspace();
      } catch (err) {
        const apiErr = extractApiError(err);
        setError(apiErr.message);
        throw apiErr;
      } finally {
        setIsLoading(false);
      }
    },
    [loadWorkspace],
  );

  const loginWithGoogleCode = useCallback(
    async (code: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await authApi.exchangeGoogleAuthCode(code);
        tenantTokenStorage.setTokens(res.tokens);
        await loadWorkspace();
      } catch (err) {
        const apiErr = extractApiError(err);
        setError(apiErr.message);
        throw apiErr;
      } finally {
        setIsLoading(false);
      }
    },
    [loadWorkspace],
  );

  const logout = useCallback(async () => {
    const refreshToken = tenantTokenStorage.getRefreshToken();
    try {
      if (refreshToken) {
        await authApi.logout(refreshToken);
      }
    } catch {
      // Clear local session regardless if refresh token was already revoked.
    } finally {
      clearState();
    }
  }, [clearState]);

  const logoutAll = useCallback(async () => {
    try {
      await authApi.logoutAll();
    } finally {
      clearState();
    }
  }, [clearState]);

  const selectOrganization = useCallback(
    (organizationId: string) => {
      const authorized = organizations.find(
        (item) => item.organization.id === organizationId,
      );
      if (!authorized) {
        return;
      }
      setActiveOrgId(authorized.organization.id);
      tenantTokenStorage.setActiveOrganizationId(authorized.organization.id);
    },
    [organizations],
  );

  const refreshWorkspace = useCallback(async () => {
    setError(null);
    await loadWorkspace();
  }, [loadWorkspace]);

  const createOrganization = useCallback(
    async (payload: {
      name: string;
      slug?: string;
      type?: 'BUSINESS' | 'AGENCY';
    }) => {
      const created = await organizationsApi.createOrganization(payload);
      tenantTokenStorage.setActiveOrganizationId(created.organization.id);
      await loadWorkspace();
      return created;
    },
    [loadWorkspace],
  );

  const acceptInvitation = useCallback(
    async (membershipId: string) => {
      const accepted = await organizationsApi.acceptInvitation(membershipId);
      tenantTokenStorage.setActiveOrganizationId(accepted.organization.id);
      await loadWorkspace();
    },
    [loadWorkspace],
  );

  const activeOrg = useMemo(
    () =>
      organizations.find((item) => item.organization.id === activeOrgId) ??
      null,
    [organizations, activeOrgId],
  );

  const hasRole = useCallback(
    (allowed: OrganizationRole[]) => {
      if (!activeOrg) return false;
      return allowed.includes(activeOrg.membership.role);
    },
    [activeOrg],
  );

  const canManageOrg = useMemo(() => {
    if (!activeOrg) return false;
    const perms = activeOrg.membership.effectivePermissions;
    if (perms) {
      return hasTenantPermission(perms, PERMISSION_KEYS.BUSINESSES_EDIT);
    }
    return (
      activeOrg.membership.role === OrganizationRole.OWNER ||
      activeOrg.membership.role === OrganizationRole.ADMIN
    );
  }, [activeOrg]);

  const canManageTeam = useMemo(() => {
    if (!activeOrg) return false;
    const perms = activeOrg.membership.effectivePermissions;
    if (perms) {
      return hasTenantPermission(perms, PERMISSION_KEYS.TEAM_VIEW);
    }
    return [
      OrganizationRole.OWNER,
      OrganizationRole.ADMIN,
      OrganizationRole.MANAGER,
      OrganizationRole.BUSINESS_MANAGER,
    ].some((role) => role === activeOrg.membership.role);
  }, [activeOrg]);

  const session = useMemo(() => ({ user, activeOrg, isInitialized }), [user, activeOrg, isInitialized]);
  const value = useMemo<AuthContextValue>(() => ({
    user,
    organizations,
    activeOrg,
    invitations,
    isInitialized,
    isLoading,
    error,
    canManageOrg,
    canManageTeam,
    hasRole,
    login,
    register,
    loginWithGoogleCode,
    logout,
    logoutAll,
    selectOrganization,
    refreshWorkspace,
    createOrganization,
    acceptInvitation,
  }), [
    user,
    organizations,
    activeOrg,
    invitations,
    isInitialized,
    isLoading,
    error,
    canManageOrg,
    canManageTeam,
    hasRole,
    login,
    register,
    loginWithGoogleCode,
    logout,
    logoutAll,
    selectOrganization,
    refreshWorkspace,
    createOrganization,
    acceptInvitation,
  ]);

  return (
    <TenantSessionContext.Provider value={session}>
      <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
    </TenantSessionContext.Provider>
  );
}
