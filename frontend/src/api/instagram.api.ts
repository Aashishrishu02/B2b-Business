import { platformApi, tenantApi } from './client';
import type { ApiSuccessResponse } from '../types/api';

export interface InstagramMetaConfig {
  configured: boolean;
  graphApiVersion: string;
  requiredScopes: string[];
  optionalScopes: string[];
  redirectUriConfigured: boolean;
  missingEnvVars: string[];
  supportedAccountTypes: string[];
  unsupportedNotice: string;
}

export interface InstagramConnectionSummary {
  id: string;
  organizationId: string;
  metaUserId: string;
  metaUserName: string | null;
  metaUserEmail: string | null;
  tokenExpiresAt: string | null;
  grantedScopes: string[];
  status: 'ACTIVE' | 'REAUTH_REQUIRED' | 'DISCONNECTED';
  connectedAt: string;
  lastRefreshedAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface InstagramAccountSummary {
  id: string;
  organizationId: string;
  locationId: string | null;
  connectionId: string;
  igUserId: string;
  facebookPageId: string;
  facebookPageName: string;
  username: string;
  name: string | null;
  accountType: 'BUSINESS' | 'CREATOR' | string;
  profilePictureUrl: string | null;
  biography: string | null;
  website: string | null;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
  isDefault: boolean;
  isActive: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  location?: { id: string; name: string } | null;
  connection?: {
    id: string;
    metaUserName: string | null;
    status: string;
    tokenExpiresAt: string | null;
    lastRefreshedAt: string | null;
  };
}

export interface DiscoveredInstagramAccount {
  igUserId: string;
  connectionId: string;
  facebookPageId: string;
  facebookPageName: string;
  username: string;
  name: string | null;
  accountType: string;
  profilePictureUrl: string | null;
  biography: string | null;
  website: string | null;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
  alreadyMapped: boolean;
}

export interface InstagramStatusPayload {
  metaConfig: InstagramMetaConfig;
  connections: InstagramConnectionSummary[];
  accounts: InstagramAccountSummary[];
}

export interface InstagramDiscoverPayload {
  accounts: DiscoveredInstagramAccount[];
  pagesWithoutInstagramCount: number;
  totalPagesInspected: number;
  notice: string | null;
}

export interface InstagramInsightPoint {
  date: string;
  reach: number | null;
  views: number | null;
  accountsEngaged: number | null;
  totalInteractions: number | null;
  followerCountDelta: number | null;
}

export interface InstagramMediaInsightItem {
  id: string;
  caption: string | null;
  mediaType: string;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  permalink: string | null;
  timestamp: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  views: number | null;
  reach: number | null;
  saved: number | null;
  shares: number | null;
  totalInteractions: number | null;
  insightsUnavailableReason?: string | null;
}

export interface InstagramInsightsPayload {
  status: 'NOT_MAPPED' | 'SYNCED';
  account: InstagramAccountSummary | null;
  dateRange: { startDate: string; endDate: string };
  profile: {
    id: string;
    username: string;
    name: string | null;
    profilePictureUrl: string | null;
    biography: string | null;
    website: string | null;
    followersCount: number | null;
    followsCount: number | null;
    mediaCount: number | null;
  } | null;
  totals: {
    followers: number | null;
    follows: number | null;
    mediaCount: number | null;
    reach: number | null;
    views: number | null;
    accountsEngaged: number | null;
    totalInteractions: number | null;
    followerCountDelta: number | null;
  };
  series: InstagramInsightPoint[];
  media: InstagramMediaInsightItem[];
  warnings: string[];
  syncedAt?: string;
  cached: boolean;
}

function getClient(isPlatform: boolean, organizationId?: string | null) {
  if (isPlatform) {
    if (!organizationId) {
      throw new Error('Select a business workspace first.');
    }
    return {
      api: platformApi,
      base: `/platform/instagram/${organizationId}`,
    };
  }
  return {
    api: tenantApi,
    base: '/instagram',
  };
}

export const instagramApi = {
  async getStatus(isPlatform: boolean, organizationId?: string | null) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.get<ApiSuccessResponse<InstagramStatusPayload>>(`${base}/status`);
    return res.data.data;
  },

  async getConnectUrl(
    isPlatform: boolean,
    organizationId: string | null | undefined,
    params?: { returnPath?: string; connectionId?: string },
  ) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.get<ApiSuccessResponse<{ authorizationUrl: string; expiresInSeconds: number }>>(
      `${base}/connect`,
      { params },
    );
    return res.data.data;
  },

  async refreshToken(isPlatform: boolean, organizationId: string | null | undefined, connectionId: string) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.post<ApiSuccessResponse<InstagramConnectionSummary>>(
      `${base}/connections/${connectionId}/refresh`,
    );
    return res.data.data;
  },

  async disconnect(isPlatform: boolean, organizationId: string | null | undefined, connectionId: string) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.delete<ApiSuccessResponse<{ disconnected: boolean }>>(
      `${base}/connections/${connectionId}`,
    );
    return res.data.data;
  },

  async discover(
    isPlatform: boolean,
    organizationId: string | null | undefined,
    connectionId?: string,
  ) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.get<ApiSuccessResponse<InstagramDiscoverPayload>>(`${base}/discover`, {
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data.data;
  },

  async mapAccount(
    isPlatform: boolean,
    organizationId: string | null | undefined,
    payload: { connectionId: string; igUserId: string; locationId?: string | null; isDefault?: boolean },
  ) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.post<ApiSuccessResponse<InstagramAccountSummary>>(`${base}/accounts`, payload);
    return res.data.data;
  },

  async updateAccount(
    isPlatform: boolean,
    organizationId: string | null | undefined,
    accountId: string,
    payload: { locationId?: string | null; isDefault?: boolean; isActive?: boolean },
  ) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.patch<ApiSuccessResponse<InstagramAccountSummary>>(
      `${base}/accounts/${accountId}`,
      payload,
    );
    return res.data.data;
  },

  async removeAccount(
    isPlatform: boolean,
    organizationId: string | null | undefined,
    accountId: string,
  ) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.delete<ApiSuccessResponse<{ deleted: boolean }>>(
      `${base}/accounts/${accountId}`,
    );
    return res.data.data;
  },

  async getInsights(
    isPlatform: boolean,
    organizationId: string | null | undefined,
    params: {
      accountId?: string;
      locationId?: string;
      preset?: '7d' | '30d' | '90d' | 'custom';
      startDate?: string;
      endDate?: string;
      forceRefresh?: boolean;
    },
  ) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.get<ApiSuccessResponse<InstagramInsightsPayload>>(`${base}/insights`, {
      params,
    });
    return res.data.data;
  },
};
