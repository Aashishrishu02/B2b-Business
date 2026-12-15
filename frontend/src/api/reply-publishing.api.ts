import { platformApi, tenantApi, tenantTokenStorage } from './client';
import type { ApiSuccessResponse } from '../types/api';

export type PublishAttemptStatus =
  | 'QUEUED'
  | 'PUBLISHING'
  | 'RETRYING'
  | 'PUBLISHED'
  | 'BLOCKED'
  | 'FAILED'
  | 'RECONCILIATION_REQUIRED'
  | 'CANCELLED';

export type ApprovalSource = 'HUMAN' | 'AUTOMATION';

export interface LivePublishingStatus {
  envEnabled: boolean;
  configEnabled: boolean;
  effectiveEnabled: boolean;
  emergencyStopActive?: boolean;
  emergencyStopReason?: string | null;
  updatedAt?: string | null;
  updatedByAdminId?: string | null;
  reason?: string | null;
}

export type PublishingControlFeature =
  | 'reviewReplies'
  | 'posts'
  | 'media'
  | 'scheduledPosts'
  | 'postAutoPilot';

export interface PublishingControlGate {
  feature: PublishingControlFeature;
  configKey: string;
  envEnabled: boolean;
  configEnabled: boolean;
  effectiveEnabled: boolean;
  updatedAt: string | null;
  updatedByAdminId: string | null;
  reason: string | null;
}

export interface PublishingControlsState {
  emergencyStop: {
    active: boolean;
    reason: string | null;
    verified: boolean;
  };
  envEnabled: boolean;
  gates: Record<PublishingControlFeature, PublishingControlGate>;
}

export interface ReplyPublishAttemptItem {
  id: string;
  organizationId: string;
  locationId: string;
  reviewId: string;
  approvalSource: ApprovalSource;
  status: PublishAttemptStatus;
  attemptCount: number;
  maxAttempts: number;
  reviewRevision: number;
  draftVersion: number;
  automationVersion: number;
  replyTextSnapshot: string;
  googleReplyId: string | null;
  googleUpdateTime: string | null;
  lastErrorCategory: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  queuedAt: string;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  publishedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  organization?: { id: string; name: string } | null;
  location?: { id: string; name: string } | null;
  review?: {
    id: string;
    reviewerName: string | null;
    starRating: number;
    comment: string | null;
    status: string;
    publishedReply: string | null;
    publishedAt: string | null;
  } | null;
  requestedByUser?: { id: string; name: string; email: string } | null;
  requestedByAdmin?: { id: string; name: string; email: string } | null;
  cancelledByUser?: { id: string; name: string; email: string } | null;
  cancelledByAdmin?: { id: string; name: string; email: string } | null;
}

export interface PublishingHistoryResponse {
  items: ReplyPublishAttemptItem[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface RequestPublishPayload {
  confirmed: boolean;
  expectedReviewRevision: number;
  expectedDraftVersion: number;
  expectedAutomationVersion: number;
}

// Publishing endpoints require organization membership even for global gate status.
// Capture the active organization when each request is sent; preserve explicit headers.
tenantApi.interceptors.request.use((config) => {
  if (config.url?.startsWith('/publishing/')) {
    const organizationId = tenantTokenStorage.getActiveOrganizationId();
    if (organizationId && !config.headers['x-organization-id']) {
      config.headers['x-organization-id'] = organizationId;
    }
  }
  return config;
});

function getClient(mode: 'platform' | 'tenant') {
  return mode === 'platform' ? platformApi : tenantApi;
}

function getPrefix(mode: 'platform' | 'tenant') {
  return mode === 'platform' ? '/platform/publishing' : '/publishing';
}

export const replyPublishingApi = {
  async getLiveStatus(
    mode: 'platform' | 'tenant',
  ): Promise<LivePublishingStatus> {
    const res = await getClient(mode).get<
      ApiSuccessResponse<LivePublishingStatus>
    >(`${getPrefix(mode)}/live-status`);
    return res.data.data;
  },

  async setLiveStatus(
    enabled: boolean,
    reason?: string,
  ): Promise<LivePublishingStatus> {
    const res = await platformApi.post<ApiSuccessResponse<LivePublishingStatus>>(
      '/platform/publishing/live-status',
      { enabled, reason },
    );
    return res.data.data;
  },

  async getControls(
    mode: 'platform' | 'tenant' = 'platform',
  ): Promise<PublishingControlsState> {
    const res = await getClient(mode).get<
      ApiSuccessResponse<PublishingControlsState>
    >(`${getPrefix(mode)}/controls`);
    return res.data.data;
  },

  async setControl(
    feature: PublishingControlFeature,
    enabled: boolean,
    reason?: string,
  ): Promise<PublishingControlsState> {
    const res = await platformApi.post<
      ApiSuccessResponse<PublishingControlsState>
    >('/platform/publishing/controls', { feature, enabled, reason });
    return res.data.data;
  },

  async requestPublish(
    mode: 'platform' | 'tenant',
    reviewId: string,
    payload: RequestPublishPayload,
  ): Promise<ReplyPublishAttemptItem> {
    const res = await getClient(mode).post<
      ApiSuccessResponse<ReplyPublishAttemptItem>
    >(`${getPrefix(mode)}/reviews/${reviewId}/request`, payload);
    return res.data.data;
  },

  async directPublish(
    reviewId: string,
    payload: { confirmed: boolean; replyText?: string; expectedReviewRevision?: number },
  ): Promise<ReplyPublishAttemptItem> {
    const res = await platformApi.post<
      ApiSuccessResponse<ReplyPublishAttemptItem>
    >(`/platform/publishing/reviews/${reviewId}/direct-publish`, payload);
    return res.data.data;
  },

  async getReviewPublishingStatus(
    mode: 'platform' | 'tenant',
    reviewId: string,
  ): Promise<{
    review: {
      id: string;
      status: string;
      publishedReply: string | null;
      publishedAt: string | null;
      lastPublishError: string | null;
    };
    attempts: ReplyPublishAttemptItem[];
  }> {
    const res = await getClient(mode).get<
      ApiSuccessResponse<{
        review: {
          id: string;
          status: string;
          publishedReply: string | null;
          publishedAt: string | null;
          lastPublishError: string | null;
        };
        attempts: ReplyPublishAttemptItem[];
      }>
    >(`${getPrefix(mode)}/reviews/${reviewId}/status`);
    return res.data.data;
  },

  async listHistory(
    mode: 'platform' | 'tenant',
    params?: {
      organizationId?: string;
      locationId?: string;
      approvalSource?: ApprovalSource | '';
      status?: PublishAttemptStatus | '';
      page?: number;
      limit?: number;
    },
  ): Promise<PublishingHistoryResponse> {
    const cleanParams = Object.fromEntries(
      Object.entries(params ?? {}).filter(
        ([, v]) => v !== undefined && v !== null && v !== '',
      ),
    );
    const res = await getClient(mode).get<
      ApiSuccessResponse<PublishingHistoryResponse>
    >(`${getPrefix(mode)}/history`, { params: cleanParams });
    return res.data.data;
  },

  async getAttemptDetail(
    mode: 'platform' | 'tenant',
    attemptId: string,
  ): Promise<ReplyPublishAttemptItem> {
    const res = await getClient(mode).get<
      ApiSuccessResponse<ReplyPublishAttemptItem>
    >(`${getPrefix(mode)}/attempts/${attemptId}`);
    return res.data.data;
  },

  async retryAttempt(
    mode: 'platform' | 'tenant',
    attemptId: string,
  ): Promise<ReplyPublishAttemptItem> {
    const res = await getClient(mode).post<
      ApiSuccessResponse<ReplyPublishAttemptItem>
    >(`${getPrefix(mode)}/attempts/${attemptId}/retry`);
    return res.data.data;
  },

  async cancelAttempt(
    mode: 'platform' | 'tenant',
    attemptId: string,
  ): Promise<ReplyPublishAttemptItem> {
    const res = await getClient(mode).post<
      ApiSuccessResponse<ReplyPublishAttemptItem>
    >(`${getPrefix(mode)}/attempts/${attemptId}/cancel`);
    return res.data.data;
  },

  async reconcileAttempt(
    mode: 'platform' | 'tenant',
    attemptId: string,
  ): Promise<ReplyPublishAttemptItem> {
    const res = await getClient(mode).post<
      ApiSuccessResponse<ReplyPublishAttemptItem>
    >(`${getPrefix(mode)}/attempts/${attemptId}/reconcile`);
    return res.data.data;
  },
};
