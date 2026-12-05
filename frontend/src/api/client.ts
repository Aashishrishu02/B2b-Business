import axios, {
  type AxiosError,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from 'axios';
import type { ApiSuccessResponse, AuthTokens } from '../types/api';

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:5001/api/v1'
).replace(/\/+$/, '');

const TENANT_ACCESS_KEY = 'meridian_tenant_access_token';
const TENANT_REFRESH_KEY = 'meridian_tenant_refresh_token';
const ACTIVE_ORG_KEY = 'meridian_active_organization_id';

const PLATFORM_ACCESS_KEY = 'meridian_platform_access_token';
const PLATFORM_REFRESH_KEY = 'meridian_platform_refresh_token';

export const tenantTokenStorage = {
  getAccessToken: (): string | null => localStorage.getItem(TENANT_ACCESS_KEY),
  getRefreshToken: (): string | null =>
    localStorage.getItem(TENANT_REFRESH_KEY),
  setTokens: (tokens: AuthTokens): void => {
    localStorage.setItem(TENANT_ACCESS_KEY, tokens.accessToken);
    localStorage.setItem(TENANT_REFRESH_KEY, tokens.refreshToken);
  },
  clearTokens: (): void => {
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

  let refreshPromise: Promise<string | null> | null = null;

  instance.interceptors.request.use((config) => {
    const token = options.getAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  });

  instance.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
      const originalRequest = error.config as RetryableRequestConfig | undefined;
      const status = error.response?.status;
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
