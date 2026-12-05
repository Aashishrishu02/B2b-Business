import { tenantApi } from './client';
import type {
  ApiSuccessResponse,
  BillingStatus,
  Plan,
  Subscription,
  UsageSummary,
} from '../types/api';

export const billingApi = {
  async listPlans(): Promise<Plan[]> {
    const res = await tenantApi.get<ApiSuccessResponse<Plan[]>>('/plans');
    return res.data.data;
  },

  async getOrganizationSubscription(
    organizationId: string,
  ): Promise<Subscription | null> {
    const res = await tenantApi.get<ApiSuccessResponse<Subscription | null>>(
      `/organizations/${organizationId}/subscription`,
    );
    return res.data.data;
  },

  async getOrganizationUsage(organizationId: string): Promise<UsageSummary> {
    const res = await tenantApi.get<ApiSuccessResponse<UsageSummary>>(
      `/organizations/${organizationId}/usage`,
    );
    return res.data.data;
  },

  async getOrganizationBillingStatus(
    organizationId: string,
  ): Promise<BillingStatus> {
    const res = await tenantApi.get<ApiSuccessResponse<BillingStatus>>(
      `/organizations/${organizationId}/billing/status`,
    );
    return res.data.data;
  },
};
