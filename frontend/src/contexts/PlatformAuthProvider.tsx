import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  platformTokenStorage,
  registerPlatformSessionExpiredHandler,
} from '../api/client';
import { extractApiError } from '../api/errors';
import { platformApiService } from '../api/platform.api';
import type {
  PlatformAdminProfile,
  PlatformLocationPortfolioItem,
  PlatformOrganizationItem,
} from '../types/api';
import {
  PlatformAuthContext, PlatformSessionContext,
  type GbpAuthNotice,
  type PlatformAuthContextValue,
} from './platform-auth-context';

const PLATFORM_ACTIVE_BUSINESS_KEY = 'meridian_platform_active_business_id';
const PLATFORM_ACTIVE_LOCATION_KEY = 'meridian_platform_active_location_id';

function readStoredId(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStoredId(key: string, value: string | null): void {
  try {
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota or SSR errors cleanly.
  }
}

export function PlatformAuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<PlatformAdminProfile | null>(null);
  const [businesses, setBusinesses] = useState<PlatformOrganizationItem[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(() =>
    readStoredId(PLATFORM_ACTIVE_BUSINESS_KEY),
  );
  const [activeBusinessLocations, setActiveBusinessLocations] = useState<
    PlatformLocationPortfolioItem[]
  >([]);
  const [activeLocationId, setActiveLocationId] = useState<string | null>(() =>
    readStoredId(PLATFORM_ACTIVE_LOCATION_KEY),
  );
  const locationsRequest = useRef(0);
  const locationsAbort = useRef<AbortController | null>(null);
  const activeBusinessIdRef = useRef<string | null>(activeBusinessId);
  const activeLocationIdRef = useRef<string | null>(activeLocationId);

  useEffect(() => {
    activeBusinessIdRef.current = activeBusinessId;
    activeLocationIdRef.current = activeLocationId;
  }, [activeBusinessId, activeLocationId]);
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gbpAuthNotice, setGbpAuthNotice] = useState<GbpAuthNotice | null>(null);

  const clearGbpAuthNotice = useCallback(() => {
    setGbpAuthNotice(null);
  }, []);

  const portfolioVersion = useRef(0);
  const clearState = useCallback(() => {
    portfolioVersion.current++;
    setLocationsLoading(false);
    locationsAbort.current?.abort();
    locationsRequest.current += 1;
    platformTokenStorage.clearTokens();
    writeStoredId(PLATFORM_ACTIVE_BUSINESS_KEY, null);
    writeStoredId(PLATFORM_ACTIVE_LOCATION_KEY, null);
    activeBusinessIdRef.current = null;
    activeLocationIdRef.current = null;
    setAdmin(null);
    setGbpAuthNotice(null);
    setBusinesses([]);
    setActiveBusinessId(null);
    setActiveBusinessLocations([]);
    setActiveLocationId(null);
  }, []);

  const loadLocationsForBusiness = useCallback(
    async (organizationId: string | null) => {
      locationsAbort.current?.abort();
      const controller = new AbortController();
      locationsAbort.current = controller;
      const request = ++locationsRequest.current;
      if (!organizationId) {
        setLocationsLoading(false);
        setActiveBusinessLocations([]);
        setActiveLocationId(null);
        writeStoredId(PLATFORM_ACTIVE_LOCATION_KEY, null);
        return;
      }

      setLocationsLoading(true);
      try {
        const res = await platformApiService.listLocations({
          organizationId,
          page: 1,
          limit: 100,
        }, controller.signal);
        if (request !== locationsRequest.current || activeBusinessIdRef.current !== organizationId) return;
        const authorized = res.items.filter((item) => item.organizationId === organizationId);
        setActiveBusinessLocations(authorized);
        // null explicitly means All Locations; never resurrect a stored location hint.
        const currentLocId = activeLocationIdRef.current;
        if (currentLocId) {
          const valid = authorized.some(
            (loc) =>
              loc.id === currentLocId &&
              loc.organizationId === organizationId,
          );
          if (!valid) {
            setActiveLocationId(null);
            writeStoredId(PLATFORM_ACTIVE_LOCATION_KEY, null);
          }
        }
      } catch {
        if (request !== locationsRequest.current) return;
        setActiveBusinessLocations([]);
        setActiveLocationId(null);
        writeStoredId(PLATFORM_ACTIVE_LOCATION_KEY, null);
      } finally {
        if (request === locationsRequest.current) setLocationsLoading(false);
      }
    },
    [],
  );

  const loadBusinesses = useCallback(async () => {
    const version = ++portfolioVersion.current;
    const res = await platformApiService.listOrganizations({
      page: 1,
      limit: 100,
    });
    if (version !== portfolioVersion.current) return;
    setBusinesses(res.items);

    const currentBizId =
      activeBusinessIdRef.current ?? readStoredId(PLATFORM_ACTIVE_BUSINESS_KEY);
    if (currentBizId) {
      const stillExists = res.items.some((b) => b.id === currentBizId);
      if (!stillExists) {
        locationsAbort.current?.abort();
        locationsRequest.current += 1;
        activeBusinessIdRef.current = null;
        activeLocationIdRef.current = null;
        setLocationsLoading(false);
        writeStoredId(PLATFORM_ACTIVE_BUSINESS_KEY, null);
        writeStoredId(PLATFORM_ACTIVE_LOCATION_KEY, null);
        setActiveBusinessId(null);
        setActiveLocationId(null);
        setActiveBusinessLocations([]);
        return;
      }
      await loadLocationsForBusiness(currentBizId);
    } else {
      setActiveBusinessLocations([]);
      setActiveLocationId(null);
      writeStoredId(PLATFORM_ACTIVE_LOCATION_KEY, null);
    }
  }, [loadLocationsForBusiness]);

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
        if (!active) return;
        setAdmin(profile);
        if (profile.mustChangePassword) {
          setBusinesses([]);
          setActiveBusinessLocations([]);
          return;
        }
        const orgsRes = await platformApiService.listOrganizations({ page: 1, limit: 100 });
        if (!active) return;
        setBusinesses(orgsRes.items);
        const currentBizId =
          activeBusinessIdRef.current ?? readStoredId(PLATFORM_ACTIVE_BUSINESS_KEY);
        if (currentBizId) {
          const stillExists = orgsRes.items.some((b) => b.id === currentBizId);
          if (!stillExists) {
            writeStoredId(PLATFORM_ACTIVE_BUSINESS_KEY, null);
            writeStoredId(PLATFORM_ACTIVE_LOCATION_KEY, null);
            setActiveBusinessId(null);
            setActiveLocationId(null);
            setActiveBusinessLocations([]);
          } else {
            if (!activeBusinessIdRef.current) {
              setActiveBusinessId(currentBizId);
            }
            void loadLocationsForBusiness(currentBizId);
          }
        }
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
  }, [clearState, loadLocationsForBusiness]);

  const login = useCallback(
    async (payload: { email: string; password: string }) => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await platformApiService.login(payload);
        platformTokenStorage.setTokens(res.tokens);
        setAdmin(res.admin);
        if (res.admin.mustChangePassword) {
          setBusinesses([]);
          setActiveBusinessLocations([]);
        } else {
          await loadBusinesses();
        }
      } catch (err) {
        const apiErr = extractApiError(err);
        setError(apiErr.message);
        throw apiErr;
      } finally {
        setIsLoading(false);
      }
    },
    [loadBusinesses],
  );

  const completeGoogleLogin = useCallback(
    async (code: string): Promise<{ returnPath: string }> => {
      setIsLoading(true);
      setError(null);
      try {
        performance.mark('google-session-exchange-start');
        const res = await platformApiService.exchangeSuperAdminGoogleCode(code);
        performance.mark('google-session-exchange-end');
        performance.measure('google-session-exchange', 'google-session-exchange-start', 'google-session-exchange-end');
        platformTokenStorage.setTokens(res.tokens);
        // The exchange already returns the verified session profile.
        setAdmin(res.admin);
        setGbpAuthNotice(res.gbpAuthorization);
        // Portfolio loading must not hold the OAuth redirect or dashboard shell.
        performance.mark('google-portfolio-start');
        void loadBusinesses().catch((err) => setError(extractApiError(err).message)).finally(() => {
          performance.mark('google-portfolio-end');
          performance.measure('google-portfolio', 'google-portfolio-start', 'google-portfolio-end');
        });
        return { returnPath: res.returnPath || '/dashboard' };
      } catch (err) {
        const apiErr = extractApiError(err);
        setError(apiErr.message);
        throw apiErr;
      } finally {
        setIsLoading(false);
      }
    },
    [loadBusinesses],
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

  const selectBusiness = useCallback(
    (businessId: string | null, locationId?: string | null) => {
      const normalizedBiz = businessId && businesses.some((business) => business.id === businessId) ? businessId : null;
      const changed = activeBusinessIdRef.current !== normalizedBiz;
      const normalizedLoc =
        normalizedBiz && locationId ? locationId : null;
      if (!changed && normalizedLoc === activeLocationIdRef.current) return;
      activeBusinessIdRef.current = normalizedBiz;
      activeLocationIdRef.current = normalizedLoc;
      setActiveBusinessId(normalizedBiz);
      writeStoredId(PLATFORM_ACTIVE_BUSINESS_KEY, normalizedBiz);
      setActiveLocationId(normalizedLoc);
      writeStoredId(PLATFORM_ACTIVE_LOCATION_KEY, normalizedLoc);
      if (changed) setActiveBusinessLocations([]);
      if (changed || (normalizedLoc && !activeBusinessLocations.some((loc) => loc.id === normalizedLoc))) {
        void loadLocationsForBusiness(normalizedBiz);
      }
    },
    [activeBusinessLocations, businesses, loadLocationsForBusiness],
  );

  const selectLocation = useCallback((locationId: string | null) => {
    const normalized = locationId && activeBusinessLocations.some((location) => location.id === locationId && location.organizationId === activeBusinessIdRef.current) ? locationId : null;
    activeLocationIdRef.current = normalized;
    setActiveLocationId(normalized);
    writeStoredId(PLATFORM_ACTIVE_LOCATION_KEY, normalized);
  }, [activeBusinessLocations]);

  const refreshBusinesses = useCallback(async () => {
    await loadBusinesses();
  }, [loadBusinesses]);

  const refreshBusinessLocations = useCallback(
    async (organizationId?: string | null) => {
      const targetOrgId =
        organizationId !== undefined ? organizationId : activeBusinessId;
      await loadLocationsForBusiness(targetOrgId);
    },
    [activeBusinessId, loadLocationsForBusiness],
  );

  const refreshSession = useCallback(async () => {
    const profile = await platformApiService.getMe();
    setAdmin(profile);
    if (profile.mustChangePassword) {
      setBusinesses([]);
      setActiveBusinessLocations([]);
      return;
    }
    await loadBusinesses();
  }, [loadBusinesses]);

  const activeBusiness = useMemo(
    () => businesses.find((b) => b.id === activeBusinessId) ?? null,
    [businesses, activeBusinessId],
  );

  const activeLocation = useMemo(
    () =>
      activeBusinessLocations.find((l) => l.id === activeLocationId) ?? null,
    [activeBusinessLocations, activeLocationId],
  );

  const session = useMemo(() => ({ admin, isInitialized }), [admin, isInitialized]);
  const value = useMemo<PlatformAuthContextValue>(() => ({
    admin,
    businesses,
    activeBusinessId,
    activeBusiness,
    activeBusinessLocations,
    activeLocationId,
    activeLocation,
    locationsLoading,
    isInitialized,
    isLoading,
    error,
    gbpAuthNotice,
    clearGbpAuthNotice,
    login,
    completeGoogleLogin,
    logout,
    selectBusiness,
    selectLocation,
    refreshBusinesses,
    refreshBusinessLocations,
    refreshSession,
  }), [
    admin,
    businesses,
    activeBusinessId,
    activeBusiness,
    activeBusinessLocations,
    activeLocationId,
    activeLocation,
    locationsLoading,
    isInitialized,
    isLoading,
    error,
    gbpAuthNotice,
    clearGbpAuthNotice,
    login,
    completeGoogleLogin,
    logout,
    selectBusiness,
    selectLocation,
    refreshBusinesses,
    refreshBusinessLocations,
    refreshSession,
  ]);

  return (
    <PlatformSessionContext.Provider value={session}>
      <PlatformAuthContext.Provider value={value}>{children}</PlatformAuthContext.Provider>
    </PlatformSessionContext.Provider>
  );
}
