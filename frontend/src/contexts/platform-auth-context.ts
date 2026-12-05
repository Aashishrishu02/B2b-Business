import { createContext, useContext } from 'react';
import type { PlatformAdminProfile } from '../types/api';

export interface PlatformAuthContextValue {
  admin: PlatformAdminProfile | null;
  isInitialized: boolean;
  isLoading: boolean;
  error: string | null;
  login: (payload: { email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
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
