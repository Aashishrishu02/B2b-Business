import axios, {
  type AxiosError,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from 'axios';
import type { ApiSuccessResponse, AuthTokens } from '../types/api';
import { clearPrivateQueryCache } from '../lib/query-cache';

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:5001/api/v1'
).replace(/\/+$/, '');

const TENANT_ACCESS_KEY = 'meridian_tenant_access_token';
const TENANT_REFRESH_KEY = 'meridian_tenant_refresh_token';
const ACTIVE_ORG_KEY = 'meridian_active_organization_id';

const PLATFORM_ACCESS_KEY = 'meridian_platform_access_token';
const PLATFORM_REFRESH_KEY = 'meridian_platform_refresh_token';

const cacheClearers = new Set<() => void>();
export function clearAuthorizedQueryCache(): void {
  cacheClearers.forEach(clear => clear());
  clearPrivateQueryCache();
}

export const tenantTokenStorage = {
  getAccessToken: (): string | null => localStorage.getItem(TENANT_ACCESS_KEY),
  getRefreshToken: (): string | null =>
    localStorage.getItem(TENANT_REFRESH_KEY),
  setTokens: (tokens: AuthTokens): void => {
    localStorage.setItem(TENANT_ACCESS_KEY, tokens.accessToken);
    localStorage.setItem(TENANT_REFRESH_KEY, tokens.refreshToken);
  },
  clearTokens: (): void => {
    clearAuthorizedQueryCache();
    localStorage.removeItem(TENANT_ACCESS_KEY);
    localStorage.removeItem(TENANT_REFRESH_KEY);
  },
  getActiveOrganizationId: (): string | null =>
    localStorage.getItem(ACTIVE_ORG_KEY),
  setActiveOrganizationId: (organizationId: string | null): void => {
    if (organizationId) {
      localStorage.setItem(ACTIVE_ORG_KEY, organizationId);
    } else {
      localStorage.removeItem(ACTIVE_ORG_KEY);
    }
  },
};

export const platformTokenStorage = {
  getAccessToken: (): string | null =>
    localStorage.getItem(PLATFORM_ACCESS_KEY),
  getRefreshToken: (): string | null =>
    localStorage.getItem(PLATFORM_REFRESH_KEY),
  setTokens: (tokens: AuthTokens): void => {
    localStorage.setItem(PLATFORM_ACCESS_KEY, tokens.accessToken);
    localStorage.setItem(PLATFORM_REFRESH_KEY, tokens.refreshToken);
  },
  clearTokens: (): void => {
    clearAuthorizedQueryCache();
    localStorage.removeItem(PLATFORM_ACCESS_KEY);
    localStorage.removeItem(PLATFORM_REFRESH_KEY);
  },
};

let onTenantSessionExpired: (() => void) | null = null;
let onPlatformSessionExpired: (() => void) | null = null;

export function registerTenantSessionExpiredHandler(handler: () => void): void {
  onTenantSessionExpired = handler;
}

export function registerPlatformSessionExpiredHandler(
  handler: () => void,
): void {
  onPlatformSessionExpired = handler;
}

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

function createAuthApiClient(options: {
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  setTokens: (tokens: AuthTokens) => void;
  clearTokens: () => void;
  refreshPath: string;
  onSessionExpired: () => void;
}): AxiosInstance {
  const instance = axios.create({
    baseURL: API_BASE_URL,
    headers: {
      'Content-Type': 'application/json',
    },
    timeout: 15000,
  });

  // Memory only: identity and organization headers plus URL/params define scope.
  const transport = axios.getAdapter(instance.defaults.adapter);
  const pendingReads = new Map<string, ReturnType<typeof transport>>();
  let generation = 0;
  const clear = () => { generation++; pendingReads.clear(); };
  cacheClearers.add(clear);
  instance.defaults.adapter = (config) => {
    if (config.method !== 'get') {
      clear();
      return transport(config).finally(clear);
    }
    if (config.responseType === 'blob' || /\/(auth|me)(\/|$|\?)/.test(config.url || '')) return transport(config);
    const key = JSON.stringify([config.baseURL, config.url, config.params, config.headers.toJSON(), config.responseType]);
    const clone = (response: Awaited<ReturnType<typeof transport>>) => ({
      ...response, config, data: typeof response.data === 'object' ? structuredClone(response.data) : response.data,
    });
    const fetch = () => {
      let pending = pendingReads.get(key);
      if (!pending) {
        const version = generation;
        // Shared transport must not be cancelled by a single departing consumer.
        pending = transport({ ...config, signal: undefined }).then(response => {
          return response;
        }).catch(error => {
          if (axios.isAxiosError(error) && [401, 403].includes(error.response?.status || 0)) clearAuthorizedQueryCache();
          throw error;
        }).finally(() => { if (version === generation) pendingReads.delete(key); });
        pendingReads.set(key, pending);
      }
      return pending;
    };
    // Always establish current endpoint authorization before resolving a read.
    // A token and a recent cached response cannot establish current grants.

    return fetch().then(clone);
  };

  let refreshPromise: Promise<string | null> | null = null;

  instance.interceptors.request.use((config) => {
    const token = options.getAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
      if (typeof config.headers.delete === 'function') {
        config.headers.delete('Content-Type');
      } else {
        delete config.headers['Content-Type'];
      }
      if (!config.timeout || config.timeout < 60_000) {
        config.timeout = 60_000;
      }
    }
    return config;
  });

  instance.interceptors.response.use(
    (response) => {
      // Profile refreshes carry current permissions; discard previously authorized results.
      if (/\/me(?:\?|$)/.test(response.config.url || '')) clearAuthorizedQueryCache();
      return response;
    },
    async (error: AxiosError) => {
      const originalRequest = error.config as RetryableRequestConfig | undefined;
      const status = error.response?.status;
      if (status === 403 || (status === 401 && originalRequest?._retry)) {
        clearAuthorizedQueryCache();
        window.dispatchEvent(new Event('authorized-data-rejected'));
      }
      const requestUrl = originalRequest?.url ?? '';

      const isAuthEndpoint =
        requestUrl.includes('/auth/login') ||
        requestUrl.includes('/auth/register') ||
        requestUrl.includes('/auth/refresh');

      if (
        status === 401 &&
        originalRequest &&
        !originalRequest._retry &&
        !isAuthEndpoint
      ) {
        const currentRefreshToken = options.getRefreshToken();
        if (!currentRefreshToken) {
          options.clearTokens();
          options.onSessionExpired();
          return Promise.reject(error);
        }

        originalRequest._retry = true;

        if (!refreshPromise) {
          refreshPromise = axios
            .post<ApiSuccessResponse<{ tokens: AuthTokens }>>(
              `${API_BASE_URL}${options.refreshPath}`,
              { refreshToken: currentRefreshToken },
              { headers: { 'Content-Type': 'application/json' } },
            )
            .then((res) => {
              const nextTokens = res.data.data.tokens;
              options.setTokens(nextTokens);
              return nextTokens.accessToken;
            })
            .catch(() => {
              options.clearTokens();
              options.onSessionExpired();
              return null;
            })
            .finally(() => {
              refreshPromise = null;
            });
        }

        const nextAccessToken = await refreshPromise;
        if (nextAccessToken) {
          originalRequest.headers.Authorization = `Bearer ${nextAccessToken}`;
          return instance(originalRequest);
        }
      }

      return Promise.reject(error);
    },
  );

  return instance;
}

export const tenantApi = createAuthApiClient({
  getAccessToken: tenantTokenStorage.getAccessToken,
  getRefreshToken: tenantTokenStorage.getRefreshToken,
  setTokens: tenantTokenStorage.setTokens,
  clearTokens: tenantTokenStorage.clearTokens,
  refreshPath: '/auth/refresh',
  onSessionExpired: () => {
    onTenantSessionExpired?.();
  },
});

export const platformApi = createAuthApiClient({
  getAccessToken: platformTokenStorage.getAccessToken,
  getRefreshToken: platformTokenStorage.getRefreshToken,
  setTokens: platformTokenStorage.setTokens,
  clearTokens: platformTokenStorage.clearTokens,
  refreshPath: '/platform/auth/refresh',
  onSessionExpired: () => {
    onPlatformSessionExpired?.();
  },
});

export const publicApi = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 15000,
});
