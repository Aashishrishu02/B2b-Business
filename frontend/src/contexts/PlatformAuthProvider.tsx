import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  platformTokenStorage,
  registerPlatformSessionExpiredHandler,
} from '../api/client';
import { extractApiError } from '../api/errors';
import { platformApiService } from '../api/platform.api';
import type { PlatformAdminProfile } from '../types/api';
import {
  PlatformAuthContext,
  type PlatformAuthContextValue,
} from './platform-auth-context';

export function PlatformAuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<PlatformAdminProfile | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearState = useCallback(() => {
    platformTokenStorage.clearTokens();
    setAdmin(null);
  }, []);

  useEffect(() => {
    registerPlatformSessionExpiredHandler(() => {
      clearState();
    });
  }, [clearState]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      const token = platformTokenStorage.getAccessToken();
      if (!token) {
        if (active) setIsInitialized(true);
        return;
      }

      setIsLoading(true);
      try {
        const profile = await platformApiService.getMe();
        if (active) setAdmin(profile);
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
  }, [clearState]);

  const login = useCallback(
    async (payload: { email: string; password: string }) => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await platformApiService.login(payload);
        platformTokenStorage.setTokens(res.tokens);
        setAdmin(res.admin);
      } catch (err) {
        const apiErr = extractApiError(err);
        setError(apiErr.message);
        throw apiErr;
      } finally {
        setIsLoading(false);
      }
    },
    [],
  );

  const logout = useCallback(async () => {
    const refreshToken = platformTokenStorage.getRefreshToken();
    try {
      if (refreshToken) {
        await platformApiService.logout(refreshToken);
      }
    } catch {
      // Clear local session regardless.
    } finally {
      clearState();
    }
  }, [clearState]);

  const value: PlatformAuthContextValue = {
    admin,
    isInitialized,
    isLoading,
    error,
    login,
    logout,
  };

  return (
    <PlatformAuthContext.Provider value={value}>
      {children}
    </PlatformAuthContext.Provider>
  );
}
