import { platformApi, tenantApi } from './client';
import type { ApiSuccessResponse, ReviewAiAnalysis, ReviewStatus } from '../types/api';
import type { BrandTone } from './automation.api';

export interface ApprovalQueueSummary {
  pendingApproval: number;
  escalated: number;
  approved: number;
  rejected: number;
  failed: number;
  aiProcessing: number;
  autoPilotEligible: number;
}

export interface ApprovalQueueActorSummary {
  id: string;
  name: string;
  email: string;
  role?: string;
}

export interface ApprovalQueueReviewItem {
  id: string;
  organizationId: string;
  locationId: string;
  googleReviewId: string;
  reviewerName: string | null;
  isAnonymous: boolean;
  starRating: number;
  comment: string | null;
  sentiment: string;
  aiDraft: string | null;
  finalReply: string | null;
  publishedReply: string | null;
  status: ReviewStatus;
  latestRiskLevel: string | null;
  autoPublishEligible: boolean;
  processingReason: string | null;
  lastPublishError?: string | null;
  reviewRevision: number;
  draftVersion: number;
  automationVersion: number;
  approvalNotes: string | null;
  rejectionReason: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  createdAt: string;
  organization?: { id: string; name: string } | null;
  location?: { id: string; name: string; primaryCategory?: string | null } | null;
  assignedReviewerUser?: ApprovalQueueActorSummary | null;
  assignedReviewerAdmin?: ApprovalQueueActorSummary | null;
  approvedByUser?: ApprovalQueueActorSummary | null;
  approvedByAdmin?: ApprovalQueueActorSummary | null;
  rejectedByUser?: ApprovalQueueActorSummary | null;
  rejectedByAdmin?: ApprovalQueueActorSummary | null;
}

export interface ApprovalQueueAuditItem {
  id: string;
  action: string;
  fromStatus: ReviewStatus | null;
  toStatus: ReviewStatus | null;
  details: Record<string, unknown> | null;
  createdAt: string;
  actor?: ApprovalQueueActorSummary | null;
  actorPlatformAdmin?: ApprovalQueueActorSummary | null;
}

export interface ApprovalQueueReviewDetail extends ApprovalQueueReviewItem {
  aiAnalysis: ReviewAiAnalysis | null;
  audits: ApprovalQueueAuditItem[];
}

export interface AssignableReviewerOption {
  kind: 'USER' | 'PLATFORM_ADMIN';
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface ListApprovalQueueParams {
  organizationId?: string;
  locationId?: string;
  starRating?: number;
  riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  sentiment?: string;
  status?: ReviewStatus;
  autoPublishEligible?: boolean;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedApprovalQueueResponse {
  items: ApprovalQueueReviewItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface BulkApproveResponse {
  approvedCount: number;
  failedCount: number;
  results: Array<{
    reviewId: string;
    success: boolean;
    status?: ReviewStatus;
    error?: string;
  }>;
}

function getClient(isPlatformMode: boolean, organizationId?: string) {
  if (isPlatformMode) {
    return {
      api: platformApi,
      prefix: '/platform/approval-queue',
      headers: undefined,
    };
  }
  return {
    api: tenantApi,
    prefix: '/approval-queue',
    headers: organizationId ? { 'x-organization-id': organizationId } : undefined,
  };
}

export const approvalQueueApi = {
  async getSummary(
    isPlatformMode: boolean,
    params?: { organizationId?: string; locationId?: string },
  ): Promise<ApprovalQueueSummary> {
    const { api, prefix, headers } = getClient(
      isPlatformMode,
      params?.organizationId,
    );
    const res = await api.get<ApiSuccessResponse<ApprovalQueueSummary>>(
      `${prefix}/summary`,
      { params, headers },
    );
    return res.data.data;
  },

  async listQueue(
    isPlatformMode: boolean,
    params: ListApprovalQueueParams,
  ): Promise<PaginatedApprovalQueueResponse> {
    const { api, prefix, headers } = getClient(
      isPlatformMode,
      params.organizationId,
    );
    const res = await api.get<
      ApiSuccessResponse<PaginatedApprovalQueueResponse>
    >(prefix, { params, headers });
    return res.data.data;
  },

  async getReviewDetail(
    isPlatformMode: boolean,
    reviewId: string,
    organizationId?: string,
  ): Promise<ApprovalQueueReviewDetail> {
    const { api, prefix, headers } = getClient(isPlatformMode, organizationId);
    const res = await api.get<ApiSuccessResponse<ApprovalQueueReviewDetail>>(
      `${prefix}/${reviewId}`,
      { headers },
    );
    return res.data.data;
  },

  async listAssignableReviewers(
    isPlatformMode: boolean,
    reviewId: string,
    organizationId?: string,
  ): Promise<AssignableReviewerOption[]> {
    const { api, prefix, headers } = getClient(isPlatformMode, organizationId);
    const res = await api.get<ApiSuccessResponse<AssignableReviewerOption[]>>(
      `${prefix}/${reviewId}/assignable-reviewers`,
      { headers },
    );
    return res.data.data;
  },

  async approve(
    isPlatformMode: boolean,
    reviewId: string,
    payload: {
      expectedReviewRevision: number;
      expectedAutomationVersion: number;
      expectedDraftVersion: number;
      approvalNotes?: string;
    },
    organizationId?: string,
  ): Promise<ApprovalQueueReviewDetail> {
    const { api, prefix, headers } = getClient(isPlatformMode, organizationId);
    const res = await api.post<ApiSuccessResponse<ApprovalQueueReviewDetail>>(
      `${prefix}/${reviewId}/approve`,
      payload,
      { headers },
    );
    return res.data.data;
  },

  async editAndApprove(
    isPlatformMode: boolean,
    reviewId: string,
    payload: {
      replyText: string;
      expectedReviewRevision: number;
      expectedAutomationVersion: number;
      expectedDraftVersion: number;
      approvalNotes?: string;
    },
    organizationId?: string,
  ): Promise<ApprovalQueueReviewDetail> {
    const { api, prefix, headers } = getClient(isPlatformMode, organizationId);
    const res = await api.post<ApiSuccessResponse<ApprovalQueueReviewDetail>>(
      `${prefix}/${reviewId}/edit-approve`,
      payload,
      { headers },
    );
    return res.data.data;
  },

  async reject(
    isPlatformMode: boolean,
    reviewId: string,
    payload: {
      reason: string;
      expectedReviewRevision: number;
      expectedDraftVersion: number;
      expectedAutomationVersion: number;
    },
    organizationId?: string,
  ): Promise<ApprovalQueueReviewDetail> {
    const { api, prefix, headers } = getClient(isPlatformMode, organizationId);
    const res = await api.post<ApiSuccessResponse<ApprovalQueueReviewDetail>>(
      `${prefix}/${reviewId}/reject`,
      payload,
      { headers },
    );
    return res.data.data;
  },

  async regenerate(
    isPlatformMode: boolean,
    reviewId: string,
    payload: {
      expectedReviewRevision: number;
      expectedDraftVersion: number;
      expectedAutomationVersion: number;
      tone?: BrandTone;
      regenerateReason?: string;
    },
    organizationId?: string,
  ): Promise<ApprovalQueueReviewDetail> {
    const { api, prefix, headers } = getClient(isPlatformMode, organizationId);
    const res = await api.post<ApiSuccessResponse<ApprovalQueueReviewDetail>>(
      `${prefix}/${reviewId}/regenerate`,
      payload,
      { headers },
    );
    return res.data.data;
  },

  async assignReviewer(
    isPlatformMode: boolean,
    reviewId: string,
    payload: {
      assigneeKind?: 'USER' | 'PLATFORM_ADMIN' | null;
      assigneeId?: string | null;
      expectedAutomationVersion?: number;
    },
    organizationId?: string,
  ): Promise<ApprovalQueueReviewDetail> {
    const { api, prefix, headers } = getClient(isPlatformMode, organizationId);
    const res = await api.post<ApiSuccessResponse<ApprovalQueueReviewDetail>>(
      `${prefix}/${reviewId}/assign`,
      payload,
      { headers },
    );
    return res.data.data;
  },

  async bulkApprove(
    isPlatformMode: boolean,
    payload: {
      confirmed: boolean;
      items: Array<{
        reviewId: string;
        expectedReviewRevision: number;
        expectedDraftVersion: number;
        expectedAutomationVersion: number;
      }>;
      approvalNotes?: string;
    },
    organizationId?: string,
  ): Promise<BulkApproveResponse> {
    const { api, prefix, headers } = getClient(isPlatformMode, organizationId);
    const res = await api.post<ApiSuccessResponse<BulkApproveResponse>>(
      `${prefix}/bulk-approve`,
      payload,
      { headers },
    );
    return res.data.data;
  },
};
