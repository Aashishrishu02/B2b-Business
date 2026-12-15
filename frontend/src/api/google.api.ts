import { tenantApi } from './client';
import type {
  AiJobStatusItem,
  ApiSuccessResponse,
  BrandTone,
  BusinessLocationDetail,
  BusinessLocationItem,
  BusinessReviewItem,
  GbpDashboardOverview,
  GoogleAccountItem,
  GoogleAuthModel,
  GoogleConfigStatus,
  GoogleConnectionItem,
  GoogleRetentionSummary,
  PaginationMeta,
  ReviewAiAnalysisResponse,
  ReviewStatus,
  SyncJobItem,
} from '../types/api';

function orgHeader(organizationId: string) {
  return {
    headers: {
      'X-Organization-Id': organizationId,
    },
  };
}

export const googleApi = {
  async getStatus(organizationId: string): Promise<GoogleConfigStatus> {
    const res = await tenantApi.get<ApiSuccessResponse<GoogleConfigStatus>>(
      '/google/status',
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async getConnectUrl(
    organizationId: string,
    returnPath = '/locations',
    options?: {
      agencyClientId?: string;
      authModel?: GoogleAuthModel;
      reconnectConnectionId?: string;
    },
  ): Promise<{ authorizationUrl: string; expiresInSeconds: number }> {
    const res = await tenantApi.get<
      ApiSuccessResponse<{ authorizationUrl: string; expiresInSeconds: number }>
    >('/google/connect', {
      ...orgHeader(organizationId),
      params: {
        returnPath,
        ...(options?.agencyClientId
          ? { agencyClientId: options.agencyClientId }
          : {}),
        ...(options?.authModel ? { authModel: options.authModel } : {}),
        ...(options?.reconnectConnectionId
          ? { reconnectConnectionId: options.reconnectConnectionId }
          : {}),
      },
    });
    return res.data.data;
  },

  async getReconnectUrl(
    organizationId: string,
    connectionId: string,
    returnPath = '/locations',
  ): Promise<{ authorizationUrl: string; expiresInSeconds: number }> {
    const res = await tenantApi.get<
      ApiSuccessResponse<{ authorizationUrl: string; expiresInSeconds: number }>
    >(`/google/connections/${connectionId}/reconnect`, {
      ...orgHeader(organizationId),
      params: { returnPath },
    });
    return res.data.data;
  },

  async listConnections(
    organizationId: string,
  ): Promise<GoogleConnectionItem[]> {
    const res = await tenantApi.get<
      ApiSuccessResponse<GoogleConnectionItem[]>
    >('/google/connections', orgHeader(organizationId));
    return res.data.data;
  },

  async disconnectConnection(
    organizationId: string,
    connectionId: string,
  ): Promise<{ disconnected: boolean }> {
    const res = await tenantApi.delete<
      ApiSuccessResponse<{ disconnected: boolean }>
    >(`/google/connections/${connectionId}`, orgHeader(organizationId));
    return res.data.data;
  },

  async syncConnectionAccounts(
    organizationId: string,
    connectionId: string,
    asyncMode = false,
  ): Promise<GoogleAccountItem[] | SyncJobItem> {
    const res = await tenantApi.post<
      ApiSuccessResponse<GoogleAccountItem[] | SyncJobItem>
    >(
      `/google/connections/${connectionId}/sync-accounts`,
      { async: asyncMode },
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async syncConnection(
    organizationId: string,
    connectionId: string,
    asyncMode = false,
  ): Promise<
    | {
        connectionId: string;
        accountsSynced: number;
        locationsSynced: number;
        warnings: string[];
      }
    | SyncJobItem
  > {
    const res = await tenantApi.post<
      ApiSuccessResponse<
        | {
            connectionId: string;
            accountsSynced: number;
            locationsSynced: number;
            warnings: string[];
          }
        | SyncJobItem
      >
    >(
      `/google/connections/${connectionId}/sync`,
      { async: asyncMode },
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async syncAccount(
    organizationId: string,
    accountId: string,
    asyncMode = false,
  ): Promise<
    | {
        accountsSynced: number;
        locationsSynced: number;
        warnings: string[];
      }
    | SyncJobItem
  > {
    const res = await tenantApi.post<
      ApiSuccessResponse<
        | {
            accountsSynced: number;
            locationsSynced: number;
            warnings: string[];
          }
        | SyncJobItem
      >
    >(
      `/google/accounts/${accountId}/sync`,
      { async: asyncMode },
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async listAccounts(organizationId: string): Promise<GoogleAccountItem[]> {
    const res = await tenantApi.get<ApiSuccessResponse<GoogleAccountItem[]>>(
      '/google/accounts',
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async listLocations(
    organizationId: string,
    params?: { search?: string; googleAccountId?: string },
  ): Promise<BusinessLocationItem[]> {
    const res = await tenantApi.get<ApiSuccessResponse<BusinessLocationItem[]>>(
      '/google/locations',
      {
        ...orgHeader(organizationId),
        params,
      },
    );
    return res.data.data;
  },

  async syncLocations(
    organizationId: string,
    options?: { googleAccountId?: string; async?: boolean },
  ): Promise<{
    accountsSynced: number;
    locationsSynced: number;
    warnings: string[];
  }> {
    const res = await tenantApi.post<
      ApiSuccessResponse<{
        accountsSynced: number;
        locationsSynced: number;
        warnings: string[];
      }>
    >('/google/locations/sync', options ?? {}, orgHeader(organizationId));
    return res.data.data;
  },

  async getLocationDetails(
    organizationId: string,
    locationId: string,
  ): Promise<BusinessLocationDetail> {
    const res = await tenantApi.get<ApiSuccessResponse<BusinessLocationDetail>>(
      `/google/locations/${locationId}`,
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async syncLocationProfile(
    organizationId: string,
    locationId: string,
    asyncMode = true,
  ): Promise<SyncJobItem | Record<string, unknown>> {
    const res = await tenantApi.post<
      ApiSuccessResponse<SyncJobItem | Record<string, unknown>>
    >(
      `/google/locations/${locationId}/sync-profile`,
      { async: asyncMode },
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async retryFailedSync(
    organizationId: string,
    params?: { connectionId?: string; locationId?: string; jobId?: string },
  ): Promise<SyncJobItem> {
    const res = await tenantApi.post<ApiSuccessResponse<SyncJobItem>>(
      '/google/sync-retry-failed',
      params ?? {},
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async listReviews(
    organizationId: string,
    params?: {
      page?: number;
      limit?: number;
      locationId?: string;
      rating?: number;
      status?: ReviewStatus;
      unansweredOnly?: boolean;
      search?: string;
    },
  ): Promise<{ items: BusinessReviewItem[]; meta?: PaginationMeta }> {
    const res = await tenantApi.get<ApiSuccessResponse<BusinessReviewItem[]>>(
      '/google/reviews',
      {
        ...orgHeader(organizationId),
        params,
      },
    );
    return {
      items: res.data.data,
      meta: res.data.meta,
    };
  },

  async syncLocationReviews(
    organizationId: string,
    locationId: string,
    asyncMode = false,
  ): Promise<{
    locationId: string;
    totalFetched: number;
    newlyInserted: number;
    averageRating: number | null;
    totalReviewCount: number | null;
  }> {
    const res = await tenantApi.post<
      ApiSuccessResponse<{
        locationId: string;
        totalFetched: number;
        newlyInserted: number;
        averageRating: number | null;
        totalReviewCount: number | null;
      }>
    >(
      `/google/locations/${locationId}/reviews/sync`,
      { async: asyncMode },
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async publishReviewReply(
    organizationId: string,
    locationId: string,
    reviewId: string,
    comment: string,
  ): Promise<BusinessReviewItem> {
    const res = await tenantApi.post<ApiSuccessResponse<BusinessReviewItem>>(
      `/google/locations/${locationId}/reviews/${reviewId}/reply`,
      { comment },
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async getDashboard(organizationId: string): Promise<GbpDashboardOverview> {
    const res = await tenantApi.get<ApiSuccessResponse<GbpDashboardOverview>>(
      '/google/dashboard',
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async listSyncJobs(organizationId: string): Promise<SyncJobItem[]> {
    const res = await tenantApi.get<ApiSuccessResponse<SyncJobItem[]>>(
      '/google/sync-jobs',
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async getRetentionAudit(
    organizationId: string,
  ): Promise<GoogleRetentionSummary> {
    const res = await tenantApi.get<ApiSuccessResponse<GoogleRetentionSummary>>(
      '/google/retention-audit',
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async purgeExpiredRetention(organizationId: string): Promise<{
    id: string;
    expiredReviewsPurged: number;
    expiredMediaPurged: number;
    expiredPostsPurged: number;
    expiredMetricsPurged: number;
    locationsScrubbed: number;
  }> {
    const res = await tenantApi.post<
      ApiSuccessResponse<{
        id: string;
        expiredReviewsPurged: number;
        expiredMediaPurged: number;
        expiredPostsPurged: number;
        expiredMetricsPurged: number;
        locationsScrubbed: number;
      }>
    >('/google/retention-audit/purge', {}, orgHeader(organizationId));
    return res.data.data;
  },

  async getAiStatus(
    organizationId: string,
  ): Promise<{ configured: boolean; model: string }> {
    const res = await tenantApi.get<
      ApiSuccessResponse<{ configured: boolean; model: string }>
    >('/google/ai/status', orgHeader(organizationId));
    return res.data.data;
  },

  async analyzeReview(
    organizationId: string,
    reviewId: string,
    payload?: { tone?: BrandTone; brandVoice?: string },
  ): Promise<AiJobStatusItem> {
    const res = await tenantApi.post<ApiSuccessResponse<AiJobStatusItem>>(
      `/google/reviews/${reviewId}/analyze`,
      payload ?? {},
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async generateReviewDraft(
    organizationId: string,
    reviewId: string,
    payload?: { tone?: BrandTone; brandVoice?: string },
  ): Promise<AiJobStatusItem> {
    const res = await tenantApi.post<ApiSuccessResponse<AiJobStatusItem>>(
      `/google/reviews/${reviewId}/generate-draft`,
      payload ?? {},
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async regenerateReviewDraft(
    organizationId: string,
    reviewId: string,
    payload?: {
      tone?: BrandTone;
      brandVoice?: string;
      regenerateReason?: string;
    },
  ): Promise<AiJobStatusItem> {
    const res = await tenantApi.post<ApiSuccessResponse<AiJobStatusItem>>(
      `/google/reviews/${reviewId}/regenerate-draft`,
      payload ?? {},
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async generateLocationDrafts(
    organizationId: string,
    locationId: string,
    payload?: {
      tone?: BrandTone;
      brandVoice?: string;
      unansweredOnly?: boolean;
      onlyWithoutDraft?: boolean;
      limit?: number;
    },
  ): Promise<{
    locationId: string;
    queuedCount: number;
    deduplicatedCount: number;
    skippedConflictCount?: number;
    jobs: AiJobStatusItem[];
  }> {
    const res = await tenantApi.post<
      ApiSuccessResponse<{
        locationId: string;
        queuedCount: number;
        deduplicatedCount: number;
        skippedConflictCount?: number;
        jobs: AiJobStatusItem[];
      }>
    >(
      `/google/locations/${locationId}/reviews/generate-drafts`,
      payload ?? {},
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async getReviewAiAnalysis(
    organizationId: string,
    reviewId: string,
  ): Promise<ReviewAiAnalysisResponse> {
    const res = await tenantApi.get<
      ApiSuccessResponse<ReviewAiAnalysisResponse>
    >(`/google/reviews/${reviewId}/ai-analysis`, orgHeader(organizationId));
    return res.data.data;
  },
};
