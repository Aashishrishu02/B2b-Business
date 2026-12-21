import axios, {
  type AxiosError,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from 'axios';
import { isAnalyticsAccessError } from './google-errors';
import type { ApiSuccessResponse, AuthTokens } from '../types/api';
import {
  clearPrivateQueryCache,
  markQueriesStale,
  registerSwrCacheClearer,
} from '../lib/query-cache';

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:5001/api/v1'
).replace(/\/+$/, '');

const TENANT_ACCESS_KEY = 'meridian_tenant_access_token';
const TENANT_REFRESH_KEY = 'meridian_tenant_refresh_token';
const ACTIVE_ORG_KEY = 'meridian_active_organization_id';

const PLATFORM_ACCESS_KEY = 'meridian_platform_access_token';
const PLATFORM_REFRESH_KEY = 'meridian_platform_refresh_token';

export function clearAuthorizedQueryCache(): void {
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
  getActiveOrganizationId?: () => string | null;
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
  const clear = () => pendingReads.clear();
  let rotation: { from: string; to: string } | null = null;
  registerSwrCacheClearer(() => {
    rotation = null;
    clear();
  });
  instance.defaults.adapter = (config) => {
    if (config.method !== 'get') {
      clear();
      return transport(config)
        .then((response) => {
          markQueriesStale();
          return response;
        })
        .finally(clear);
    }
    // Never share one-time auth flows, downloads or custom cancellation tokens.
    if (
      config.responseType === 'blob' ||
      config.cancelToken ||
      /\/auth\//.test(config.url || '')
    ) {
      return transport(config);
    }
    const url = new URL(instance.getUri(config), window.location.origin);
    url.searchParams.sort();
    const key = JSON.stringify([
      url.href,
      Object.entries(config.headers.toJSON()).sort(),
      config.responseType,
      config.timeout,
    ]);
    let pending = pendingReads.get(key);
    if (!pending) {
      // Axios checks each caller's own signal after the shared transport settles.
      pending = transport({ ...config, signal: undefined }).finally(() => {
        if (pendingReads.get(key) === pending) pendingReads.delete(key);
      });
      pendingReads.set(key, pending);
    }
    return pending.then(
      (response) => ({
        ...response,
        config,
        data:
          typeof response.data === 'object'
            ? structuredClone(response.data)
            : response.data,
      }),
      (error: unknown) => {
        // Retry flags and response transforms must belong to the individual caller.
        if (!axios.isAxiosError(error)) throw error;
        const response = error.response && { ...error.response, config };
        throw axios.AxiosError.from(
          error,
          error.code,
          config,
          error.request,
          response,
        );
      },
    );
  };

  let refreshPromise: Promise<string | null> | null = null;

  instance.interceptors.request.use((config) => {
    const token = options.getAccessToken();
    if (
      (config as RetryableRequestConfig)._retry &&
      (!token || config.headers.Authorization !== `Bearer ${token}`)
    ) {
      throw new axios.CanceledError('Session changed before retry');
    }
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    if (options.getActiveOrganizationId) {
      const hasOrgHeader =
        Boolean(config.headers['x-organization-id']) ||
        Boolean(config.headers['X-Organization-Id']);
      const urlPath = (config.url ?? '').split('?')[0];
      const hasOrgParam = /^\/?organizations\/[0-9a-f-]{36}(\/|$)/i.test(urlPath);
      const isGlobalPath = /^\/?(auth|users|plans)(\/|$)/i.test(urlPath);
      if (!hasOrgHeader && !hasOrgParam && !isGlobalPath) {
        const activeOrgId = options.getActiveOrganizationId();
        if (activeOrgId) {
          config.headers['X-Organization-Id'] = activeOrgId;
        }
      }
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
    (response) => response,
    async (error: AxiosError) => {
      const originalRequest = error.config as
        RetryableRequestConfig | undefined;
      const status = error.response?.status;
      const sent = originalRequest?.headers.Authorization;
      const current = options.getAccessToken();
      const rotated =
        rotation &&
        sent === `Bearer ${rotation.from}` &&
        current === rotation.to;
      if (sent && sent !== `Bearer ${current}` && !rotated) {
        // A response from a previous login must not affect the new session.
        return Promise.reject(error);
      }
      if (isAnalyticsAccessError(
        originalRequest?.url ?? '', status,
        (error.response?.data as { code?: unknown } | undefined)?.code,
      )) return Promise.reject(error);
      if (status === 403 || (status === 401 && originalRequest?._retry)) {
        clearAuthorizedQueryCache();
        window.dispatchEvent(new Event('authorized-data-rejected'));
      }
      const requestUrl = originalRequest?.url ?? '';
      const responseMessage =
        typeof (error.response?.data as { message?: unknown } | undefined)
          ?.message === 'string'
          ? (
              error.response?.data as { message: string }
            ).message.toLowerCase()
          : '';

      const isAuthEndpoint =
        requestUrl.includes('/auth/login') ||
        requestUrl.includes('/auth/team-login') ||
        requestUrl.includes('/auth/register') ||
        requestUrl.includes('/auth/refresh') ||
        (requestUrl.includes('/change-password') &&
          responseMessage.includes('current password'));

      if (
        status === 401 &&
        originalRequest &&
        !originalRequest._retry &&
        !isAuthEndpoint
      ) {
        originalRequest._retry = true;
        // A slow 401 may arrive after another request finished renewing this token.
        if (rotated) {
          originalRequest.headers.Authorization = `Bearer ${current}`;
          return instance(originalRequest);
        }
        const currentRefreshToken = options.getRefreshToken();
        if (!currentRefreshToken) {
          options.clearTokens();
          options.onSessionExpired();
          return Promise.reject(error);
        }

        if (!refreshPromise) {
          refreshPromise = axios
            .post<ApiSuccessResponse<{ tokens: AuthTokens }>>(
              `${API_BASE_URL}${options.refreshPath}`,
              { refreshToken: currentRefreshToken },
              { headers: { 'Content-Type': 'application/json' } },
            )
            .then((res) => {
              const nextTokens = res.data.data.tokens;
              if (options.getRefreshToken() !== currentRefreshToken)
                return null;
              options.setTokens(nextTokens);
              rotation = current
                ? { from: current, to: nextTokens.accessToken }
                : null;
              return nextTokens.accessToken;
            })
            .catch(() => {
              if (options.getRefreshToken() !== currentRefreshToken)
                return null;
              options.clearTokens();
              options.onSessionExpired();
              return null;
            })
            .finally(() => {
              refreshPromise = null;
            });
        }

        const nextAccessToken = await refreshPromise;
        if (nextAccessToken && nextAccessToken === options.getAccessToken()) {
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
  getActiveOrganizationId: tenantTokenStorage.getActiveOrganizationId,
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
