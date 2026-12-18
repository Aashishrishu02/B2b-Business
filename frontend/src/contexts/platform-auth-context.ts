import { createContext, useContext } from 'react';
import type {
  PlatformAdminProfile,
  PlatformLocationPortfolioItem,
  PlatformOrganizationItem,
} from '../types/api';

export interface GbpAuthNotice {
  granted: boolean;
  status: 'SYNC_QUEUED' | 'SCOPE_DECLINED' | 'SYNC_QUEUE_ERROR' | 'UP_TO_DATE';
  connectionId?: string;
  syncJobId?: string;
  message: string;
}

export interface PlatformAuthContextValue {
  admin: PlatformAdminProfile | null;
  businesses: PlatformOrganizationItem[];
  activeBusinessId: string | null;
  activeBusiness: PlatformOrganizationItem | null;
  activeBusinessLocations: PlatformLocationPortfolioItem[];
  activeLocationId: string | null;
  activeLocation: PlatformLocationPortfolioItem | null;
  locationsLoading: boolean;
  isInitialized: boolean;
  isLoading: boolean;
  error: string | null;
  gbpAuthNotice: GbpAuthNotice | null;
  clearGbpAuthNotice: () => void;
  login: (payload: { email: string; password: string }) => Promise<void>;
  completeGoogleLogin: (code: string) => Promise<{ returnPath: string }>;
  logout: () => Promise<void>;
  selectBusiness: (businessId: string | null, locationId?: string | null) => void;
  selectLocation: (locationId: string | null) => void;
  refreshBusinesses: () => Promise<void>;
  refreshBusinessLocations: (organizationId?: string | null) => Promise<void>;
  refreshSession: () => Promise<void>;
}

export const PlatformAuthContext =
  createContext<PlatformAuthContextValue | null>(null);

export function usePlatformAuth(): PlatformAuthContextValue {
  const ctx = useContext(PlatformAuthContext);
  if (!ctx) {
    throw new Error(
      'usePlatformAuth must be used within a PlatformAuthProvider',
    );
  }
  return ctx;
}

type PlatformSession = Pick<PlatformAuthContextValue, 'admin' | 'isInitialized'>;
export const PlatformSessionContext = createContext<PlatformSession | null>(null);

export function usePlatformSession() {
  const session = useContext(PlatformSessionContext);
  if (!session) throw new Error('Missing PlatformAuthProvider');
  return session;
}
