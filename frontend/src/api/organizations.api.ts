import { tenantApi } from './client';
import type {
  ApiSuccessResponse,
  AuditLogEntry,
  MembershipStatus,
  Organization,
  OrganizationMember,
  OrganizationMembershipSummary,
  OrganizationRole,
  OrganizationType,
  OrganizationWithCounts,
  PaginationMeta,
  PendingInvitation,
  UserOrganizationItem,
} from '../types/api';

export interface CreateOrganizationPayload {
  name: string;
  slug?: string;
  type?: OrganizationType;
}

export interface UpdateOrganizationPayload {
  name?: string;
  slug?: string;
  type?: OrganizationType;
}

export interface InviteMemberPayload {
  email: string;
  role: OrganizationRole;
}

export interface UpdateMembershipPayload {
  role?: OrganizationRole;
  status?: MembershipStatus;
}

export const organizationsApi = {
  async listMyOrganizations(): Promise<UserOrganizationItem[]> {
    const res =
      await tenantApi.get<ApiSuccessResponse<UserOrganizationItem[]>>(
        '/organizations',
      );
    return res.data.data;
  },

  async createOrganization(
    payload: CreateOrganizationPayload,
  ): Promise<{
    organization: Organization;
    membership: OrganizationMembershipSummary;
  }> {
    const res = await tenantApi.post<
      ApiSuccessResponse<{
        organization: Organization;
        membership: OrganizationMembershipSummary;
      }>
    >('/organizations', payload);
    return res.data.data;
  },

  async getOrganizationDetails(
    organizationId: string,
  ): Promise<OrganizationWithCounts> {
    const res = await tenantApi.get<
      ApiSuccessResponse<OrganizationWithCounts>
    >(`/organizations/${organizationId}`);
    return res.data.data;
  },

  async updateOrganization(
    organizationId: string,
    payload: UpdateOrganizationPayload,
  ): Promise<Organization> {
    const res = await tenantApi.patch<ApiSuccessResponse<Organization>>(
      `/organizations/${organizationId}`,
      payload,
    );
    return res.data.data;
  },

  async listMemberships(
    organizationId: string,
  ): Promise<OrganizationMember[]> {
    const res = await tenantApi.get<ApiSuccessResponse<OrganizationMember[]>>(
      `/organizations/${organizationId}/memberships`,
    );
    return res.data.data;
  },

  async inviteMember(
    organizationId: string,
    payload: InviteMemberPayload,
  ): Promise<OrganizationMember> {
    const res = await tenantApi.post<ApiSuccessResponse<OrganizationMember>>(
      `/organizations/${organizationId}/memberships`,
      payload,
    );
    return res.data.data;
  },

  async updateMembership(
    organizationId: string,
    membershipId: string,
    payload: UpdateMembershipPayload,
  ): Promise<OrganizationMember> {
    const res = await tenantApi.patch<ApiSuccessResponse<OrganizationMember>>(
      `/organizations/${organizationId}/memberships/${membershipId}`,
      payload,
    );
    return res.data.data;
  },

  async removeMembership(
    organizationId: string,
    membershipId: string,
  ): Promise<{ removed: boolean }> {
    const res = await tenantApi.delete<
      ApiSuccessResponse<{ removed: boolean }>
    >(`/organizations/${organizationId}/memberships/${membershipId}`);
    return res.data.data;
  },

  async listInvitations(): Promise<PendingInvitation[]> {
    const res = await tenantApi.get<ApiSuccessResponse<PendingInvitation[]>>(
      '/memberships/invitations',
    );
    return res.data.data;
  },

  async acceptInvitation(membershipId: string): Promise<PendingInvitation> {
    const res = await tenantApi.post<ApiSuccessResponse<PendingInvitation>>(
      `/memberships/${membershipId}/accept`,
    );
    return res.data.data;
  },

  async getAuditLogs(
    organizationId: string,
    params?: {
      page?: number;
      limit?: number;
      action?: string;
      resourceType?: string;
    },
  ): Promise<{ items: AuditLogEntry[]; meta?: PaginationMeta }> {
    const res = await tenantApi.get<ApiSuccessResponse<AuditLogEntry[]>>(
      `/organizations/${organizationId}/audit-logs`,
      { params },
    );
    return {
      items: res.data.data,
      meta: res.data.meta,
    };
  },
};
