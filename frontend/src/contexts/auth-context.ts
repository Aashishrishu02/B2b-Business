import { createContext, useContext } from 'react';
import type { LoginPayload, RegisterPayload } from '../api/auth.api';
import type {
  OrganizationRole,
  OrganizationType,
  PendingInvitation,
  UserOrganizationItem,
  UserProfile,
} from '../types/api';

export interface AuthContextValue {
  user: UserProfile | null;
  organizations: UserOrganizationItem[];
  activeOrg: UserOrganizationItem | null;
  invitations: PendingInvitation[];
  isInitialized: boolean;
  isLoading: boolean;
  error: string | null;
  canManageOrg: boolean;
  canManageTeam: boolean;
  hasRole: (allowed: OrganizationRole[]) => boolean;
  login: (payload: LoginPayload) => Promise<void>;
  register: (payload: RegisterPayload) => Promise<void>;
  loginWithGoogleCode: (code: string) => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  selectOrganization: (organizationId: string) => void;
  refreshWorkspace: () => Promise<void>;
  createOrganization: (payload: {
    name: string;
    slug?: string;
    type?: OrganizationType;
  }) => Promise<UserOrganizationItem>;
  acceptInvitation: (membershipId: string) => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

type TenantSession = Pick<AuthContextValue, 'user' | 'activeOrg' | 'isInitialized'>;
export const TenantSessionContext = createContext<TenantSession | null>(null);

export function useTenantSession() {
  const session = useContext(TenantSessionContext);
  if (!session) throw new Error('Missing AuthProvider');
  return session;
}
