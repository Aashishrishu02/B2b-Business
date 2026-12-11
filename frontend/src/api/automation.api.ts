import { platformApi, tenantApi } from './client';
import type { ApiSuccessResponse } from '../types/api';

export type ReplyMode = 'DISABLED' | 'MANUAL' | 'APPROVAL_QUEUE' | 'AUTO_PILOT';
export type BrandTone =
  | 'PROFESSIONAL'
  | 'WARM'
  | 'CONCISE'
  | 'EMPATHETIC'
  | 'APOLOGETIC';

export interface EmergencyStopState {
  active: boolean;
  reason: string | null;
  updatedByAdminId: string | null;
  updatedByAdminEmail: string | null;
  updatedByAdminName: string | null;
  updatedAt: string | null;
  verified: boolean;
}

export interface PolicySnapshot {
  replyMode: ReplyMode;
  autoPilotEnabled: boolean;
  minAutoPublishRating: number;
  maxAutoPublishRating: number;
  defaultTone: BrandTone;
  matchReviewerLanguage: boolean;
  customInstructions: string | null;
  autoPublishConsent: boolean;
  autoPublishConsentAt: string | null;
  autoPublishConsentByUserId: string | null;
  autoPublishConsentByAdminId: string | null;
  policyVersion: number;
  policyUpdatedAt: string | null;
}

export interface LocationPolicyView extends PolicySnapshot {
  locationId: string;
  locationName: string;
  organizationId: string;
  useOrganizationDefaults: boolean;
}

export interface OrganizationAutomationResponse {
  organizationId: string;
  organizationName: string;
  policy: PolicySnapshot;
  emergencyStop: EmergencyStopState;
}

export interface EffectiveLocationPolicy {
  organizationId: string;
  locationId: string;
  locationName: string;
  useOrganizationDefaults: boolean;
  emergencyStop: EmergencyStopState;
  organizationPolicy: PolicySnapshot;
  locationPolicy: LocationPolicyView;
  effective: {
    replyMode: ReplyMode;
    autoPilotEnabled: boolean;
    minAutoPublishRating: number;
    maxAutoPublishRating: number;
    defaultTone: BrandTone;
    matchReviewerLanguage: boolean;
    customInstructions: string | null;
    autoPublishConsent: boolean;
    autoPublishEligible: boolean;
    eligibilityBlockReason: string | null;
  };
}

export interface AutomationPolicyHistoryItem {
  id: string;
  organizationId: string;
  locationId: string | null;
  scopeType: 'ORGANIZATION' | 'LOCATION';
  action: string;
  actorType: string;
  policyVersion: number;
  reason: string | null;
  createdAt: string;
  actorUser?: { id: string; name: string; email: string } | null;
  actorAdmin?: { id: string; name: string; email: string; role: string } | null;
  location?: { id: string; name: string } | null;
}

export interface UpdateOrganizationAutomationPayload {
  replyMode?: ReplyMode;
  autoPilotEnabled?: boolean;
  minAutoPublishRating?: number;
  maxAutoPublishRating?: number;
  defaultTone?: BrandTone;
  matchReviewerLanguage?: boolean;
  customInstructions?: string | null;
  expectedPolicyVersion?: number;
  reason?: string;
}

export interface UpdateLocationAutomationPayload
  extends UpdateOrganizationAutomationPayload {
  useOrganizationDefaults?: boolean;
}

export const automationApi = {
  async getEmergencyStop(isPlatformMode: boolean): Promise<EmergencyStopState> {
    const client = isPlatformMode ? platformApi : tenantApi;
    const prefix = isPlatformMode ? '/platform/automation' : '/automation';
    const res = await client.get<ApiSuccessResponse<EmergencyStopState>>(
      `${prefix}/emergency-stop`,
    );
    return res.data.data;
  },

  async setEmergencyStop(payload: {
    active: boolean;
    reason?: string;
  }): Promise<EmergencyStopState> {
    const res = await platformApi.post<ApiSuccessResponse<EmergencyStopState>>(
      '/platform/automation/emergency-stop',
      payload,
    );
    return res.data.data;
  },

  async getOrganizationSettings(
    isPlatformMode: boolean,
    organizationId: string,
  ): Promise<OrganizationAutomationResponse> {
    const res = isPlatformMode
      ? await platformApi.get<ApiSuccessResponse<OrganizationAutomationResponse>>(
          `/platform/automation/organizations/${organizationId}`,
        )
      : await tenantApi.get<ApiSuccessResponse<OrganizationAutomationResponse>>(
          '/automation/organization',
          { headers: { 'x-organization-id': organizationId } },
        );
    return res.data.data;
  },

  async updateOrganizationSettings(
    isPlatformMode: boolean,
    organizationId: string,
    payload: UpdateOrganizationAutomationPayload,
  ): Promise<OrganizationAutomationResponse> {
    const res = isPlatformMode
      ? await platformApi.patch<ApiSuccessResponse<OrganizationAutomationResponse>>(
          `/platform/automation/organizations/${organizationId}`,
          payload,
        )
      : await tenantApi.patch<ApiSuccessResponse<OrganizationAutomationResponse>>(
          '/automation/organization',
          payload,
          { headers: { 'x-organization-id': organizationId } },
        );
    return res.data.data;
  },

  async grantOrganizationConsent(
    organizationId: string,
    confirmed: boolean,
    reason?: string,
  ): Promise<OrganizationAutomationResponse> {
    const res = await platformApi.post<
      ApiSuccessResponse<OrganizationAutomationResponse>
    >(`/platform/automation/organizations/${organizationId}/consent/grant`, {
      confirmed,
      reason,
    });
    return res.data.data;
  },

  async revokeOrganizationConsent(
    organizationId: string,
    reason?: string,
  ): Promise<OrganizationAutomationResponse> {
    const res = await platformApi.post<
      ApiSuccessResponse<OrganizationAutomationResponse>
    >(`/platform/automation/organizations/${organizationId}/consent/revoke`, {
      confirmed: true,
      reason,
    });
    return res.data.data;
  },

  async getLocationSettings(
    isPlatformMode: boolean,
    organizationId: string,
    locationId: string,
  ): Promise<EffectiveLocationPolicy> {
    const res = isPlatformMode
      ? await platformApi.get<ApiSuccessResponse<EffectiveLocationPolicy>>(
          `/platform/automation/organizations/${organizationId}/locations/${locationId}`,
        )
      : await tenantApi.get<ApiSuccessResponse<EffectiveLocationPolicy>>(
          `/automation/locations/${locationId}`,
          { headers: { 'x-organization-id': organizationId } },
        );
    return res.data.data;
  },

  async updateLocationSettings(
    isPlatformMode: boolean,
    organizationId: string,
    locationId: string,
    payload: UpdateLocationAutomationPayload,
  ): Promise<EffectiveLocationPolicy> {
    const res = isPlatformMode
      ? await platformApi.patch<ApiSuccessResponse<EffectiveLocationPolicy>>(
          `/platform/automation/organizations/${organizationId}/locations/${locationId}`,
          payload,
        )
      : await tenantApi.patch<ApiSuccessResponse<EffectiveLocationPolicy>>(
          `/automation/locations/${locationId}`,
          payload,
          { headers: { 'x-organization-id': organizationId } },
        );
    return res.data.data;
  },

  async grantLocationConsent(
    organizationId: string,
    locationId: string,
    confirmed: boolean,
    reason?: string,
  ): Promise<EffectiveLocationPolicy> {
    const res = await platformApi.post<
      ApiSuccessResponse<EffectiveLocationPolicy>
    >(
      `/platform/automation/organizations/${organizationId}/locations/${locationId}/consent/grant`,
      { confirmed, reason },
    );
    return res.data.data;
  },

  async revokeLocationConsent(
    organizationId: string,
    locationId: string,
    reason?: string,
  ): Promise<EffectiveLocationPolicy> {
    const res = await platformApi.post<
      ApiSuccessResponse<EffectiveLocationPolicy>
    >(
      `/platform/automation/organizations/${organizationId}/locations/${locationId}/consent/revoke`,
      { confirmed: true, reason },
    );
    return res.data.data;
  },

  async getPolicyHistory(
    isPlatformMode: boolean,
    organizationId: string,
    locationId?: string,
  ): Promise<AutomationPolicyHistoryItem[]> {
    const params = locationId ? { locationId } : undefined;
    const res = isPlatformMode
      ? await platformApi.get<ApiSuccessResponse<AutomationPolicyHistoryItem[]>>(
          `/platform/automation/organizations/${organizationId}/history`,
          { params },
        )
      : await tenantApi.get<ApiSuccessResponse<AutomationPolicyHistoryItem[]>>(
          '/automation/history',
          { params, headers: { 'x-organization-id': organizationId } },
        );
    return res.data.data;
  },
};
