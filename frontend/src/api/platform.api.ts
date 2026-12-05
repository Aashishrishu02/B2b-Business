import { platformApi, publicApi } from './client';
import type {
  ApiSuccessResponse,
  AuditLogEntry,
  OrganizationStatus,
  PaginationMeta,
  Plan,
  PlanInterval,
  PlatformAdminProfile,
  PlatformAuthResponse,
  PlatformConfigItem,
  PlatformOrganizationItem,
  Subscription,
  SubscriptionStatus,
  UsageMetricType,
} from '../types/api';

export interface CreatePlanPayload {
  code: string;
  name: string;
  description?: string;
  interval: PlanInterval;
  trialDays?: number;
  isActive?: boolean;
  isDefault?: boolean;
  limits?: Array<{
    metricType: UsageMetricType;
    limitValue?: number | null;
    isUnlimited?: boolean;
  }>;
}

export interface AssignSubscriptionPayload {
  planId: string;
  status?: SubscriptionStatus;
  periodDays?: number;
}

export const platformApiService = {
  async login(payload: {
    email: string;
    password: string;
  }): Promise<PlatformAuthResponse> {
    const res = await publicApi.post<ApiSuccessResponse<PlatformAuthResponse>>(
      '/platform/auth/login',
      payload,
    );
    return res.data.data;
  },

  async logout(refreshToken: string): Promise<{ revoked: boolean }> {
    const res = await platformApi.post<ApiSuccessResponse<{ revoked: boolean }>>(
      '/platform/auth/logout',
      { refreshToken },
    );
    return res.data.data;
  },

  async getMe(): Promise<PlatformAdminProfile> {
    const res =
      await platformApi.get<ApiSuccessResponse<PlatformAdminProfile>>(
        '/platform/me',
      );
    return res.data.data;
  },

  async listOrganizations(params?: {
    page?: number;
    limit?: number;
    status?: OrganizationStatus;
  }): Promise<{ items: PlatformOrganizationItem[]; meta?: PaginationMeta }> {
    const res = await platformApi.get<
      ApiSuccessResponse<PlatformOrganizationItem[]>
    >('/platform/organizations', { params });
    return {
      items: res.data.data,
      meta: res.data.meta,
    };
  },

  async updateOrganizationStatus(
    organizationId: string,
    status: OrganizationStatus,
  ): Promise<PlatformOrganizationItem> {
    const res = await platformApi.patch<
      ApiSuccessResponse<PlatformOrganizationItem>
    >(`/platform/organizations/${organizationId}/status`, { status });
    return res.data.data;
  },

  async listPlans(): Promise<Plan[]> {
    const res =
      await platformApi.get<ApiSuccessResponse<Plan[]>>('/platform/plans');
    return res.data.data;
  },

  async createPlan(payload: CreatePlanPayload): Promise<Plan> {
    const res = await platformApi.post<ApiSuccessResponse<Plan>>(
      '/platform/plans',
      payload,
    );
    return res.data.data;
  },

  async assignSubscription(
    organizationId: string,
    payload: AssignSubscriptionPayload,
  ): Promise<Subscription> {
    const res = await platformApi.post<ApiSuccessResponse<Subscription>>(
      `/platform/organizations/${organizationId}/subscriptions`,
      payload,
    );
    return res.data.data;
  },

  async listConfigs(): Promise<PlatformConfigItem[]> {
    const res = await platformApi.get<ApiSuccessResponse<PlatformConfigItem[]>>(
      '/platform/configs',
    );
    return res.data.data;
  },

  async upsertConfig(payload: {
    key: string;
    value: string;
    description?: string;
    isPublic?: boolean;
  }): Promise<PlatformConfigItem> {
    const res = await platformApi.put<ApiSuccessResponse<PlatformConfigItem>>(
      '/platform/configs',
      payload,
    );
    return res.data.data;
  },

  async listAuditLogs(params?: {
    page?: number;
    limit?: number;
    action?: string;
    resourceType?: string;
  }): Promise<{ items: AuditLogEntry[]; meta?: PaginationMeta }> {
    const res = await platformApi.get<ApiSuccessResponse<AuditLogEntry[]>>(
      '/platform/audit-logs',
      { params },
    );
    return {
      items: res.data.data,
      meta: res.data.meta,
    };
  },
};
