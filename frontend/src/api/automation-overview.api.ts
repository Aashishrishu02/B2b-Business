import { platformApi, tenantApi } from './client';
import type { ApiSuccessResponse } from '../types/api';
import type { EmergencyStopState, ReplyMode } from './automation.api';
import type { LivePublishingStatus } from './reply-publishing.api';

export type AutomationDateRange = '7d' | '30d' | '90d' | 'all';

export interface AutomationOverviewResponse {
  dateRange: AutomationDateRange;
  startDate: string | null;
  endDate: string;
  metrics: {
    totalReviews: number;
    newReviews: number;
    aiProcessingReviews: number;
    pendingApprovals: number;
    escalatedReviews: number;
    approvedUnpublished: number;
    autoPilotEligible: number;
    queuedPublishAttempts: number;
    publishedReplies: number;
    failedAndBlockedAttempts: number;
    aiResponsesGenerated: number | null;
    aiUsageScope: 'UNAVAILABLE' | 'ORGANIZATION';
    responseRate: number | null;
  };
  analytics: {
    averageRating: number | null;
    ratingDistribution: Array<{ stars: number; count: number }>;
    sentimentBreakdown: {
      POSITIVE: number;
      NEUTRAL: number;
      NEGATIVE: number;
      UNKNOWN: number;
    };
    humanApprovedCount: number;
    autoApprovedCount: number;
    dailyTrends: Array<{
      date: string;
      reviews: number;
      pendingApproval: number;
      published: number;
      publishFailures: number;
    }>;
  };
  monitoring: Array<{
    locationId: string;
    locationName: string;
    organizationId: string;
    organizationName: string;
    useOrganizationDefaults: boolean;
    effectiveMode: ReplyMode;
    autoPilotEnabled: boolean;
    autoPublishConsent: boolean;
    liveAutoPublishActive: boolean;
    policyVersion: number;
    policyUpdatedAt: string | null;
  }>;
  systemHealth: {
    googleOAuth: {
      totalConnections: number;
      activeConnections: number;
      reauthRequiredConnections: number;
      status: 'CONNECTED' | 'REAUTH_REQUIRED' | 'NOT_CONNECTED';
    };
    gbpSync: {
      state:
        | 'SYNCED'
        | 'SYNC_PENDING'
        | 'SYNC_FAILED'
        | 'QUOTA_EXHAUSTED'
        | 'REAUTH_REQUIRED'
        | 'NOT_CONNECTED'
        | 'NO_REVIEWS';
      lastSyncedAt: string | null;
      lastError: string | null;
    };
    queues: {
      reviewProcessing: Record<string, number | boolean>;
      replyPublishing: Record<string, number | boolean>;
    };
    gemini: { configured: boolean };
    emergencyStop: EmergencyStopState;
    livePublishing: LivePublishingStatus;
  };
}

export interface AutomationTimelineItem {
  id: string;
  kind: 'REVIEW_AUDIT' | 'POLICY_HISTORY';
  action: string;
  summary: string;
  organizationId: string | null;
  organizationName: string | null;
  locationId: string | null;
  locationName: string | null;
  actorName: string;
  actorEmail: string | null;
  createdAt: string;
}

export const automationOverviewApi = {
  async getOverview(
    mode: 'platform' | 'tenant',
    params?: {
      organizationId?: string;
      locationId?: string;
      dateRange?: AutomationDateRange;
    },
    signal?: AbortSignal,
  ): Promise<AutomationOverviewResponse> {
    const client = mode === 'platform' ? platformApi : tenantApi;
    const url =
      mode === 'platform' ? '/platform/automation/overview' : '/automation/overview';
    const cleanParams = Object.fromEntries(
      Object.entries(params ?? {}).filter(
        ([, v]) => v !== undefined && v !== null && v !== '',
      ),
    );
    const res = await client.get<ApiSuccessResponse<AutomationOverviewResponse>>(
      url,
      { params: cleanParams, signal },
    );
    return res.data.data;
  },

  async getTimeline(
    mode: 'platform' | 'tenant',
    params?: {
      organizationId?: string;
      locationId?: string;
      dateRange?: AutomationDateRange;
      actorSearch?: string;
      limit?: number;
    },
    signal?: AbortSignal,
  ): Promise<{ items: AutomationTimelineItem[] }> {
    const client = mode === 'platform' ? platformApi : tenantApi;
    const url =
      mode === 'platform' ? '/platform/automation/timeline' : '/automation/timeline';
    const cleanParams = Object.fromEntries(
      Object.entries(params ?? {}).filter(
        ([, v]) => v !== undefined && v !== null && v !== '',
      ),
    );
    const res = await client.get<
      ApiSuccessResponse<{ items: AutomationTimelineItem[] }>
    >(url, { params: cleanParams, signal });
    return res.data.data;
  },
};
