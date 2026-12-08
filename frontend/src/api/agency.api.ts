import { tenantApi } from './client';
import type {
  AgencyClientDetailItem,
  AgencyClientItem,
  ApiSuccessResponse,
  ClientAccessRole,
  LocationAssignmentItem,
  MembershipStatus,
  PendingClientInvitationItem,
} from '../types/api';

function orgHeader(organizationId: string) {
  return {
    headers: {
      'X-Organization-Id': organizationId,
    },
  };
}

export const agencyApi = {
  async listClients(organizationId: string): Promise<AgencyClientItem[]> {
    const res = await tenantApi.get<ApiSuccessResponse<AgencyClientItem[]>>(
      '/agency/clients',
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async createClient(
    organizationId: string,
    payload: {
      name: string;
      slug?: string;
      contactName?: string;
      contactEmail?: string;
      externalRef?: string;
      notes?: string;
    },
  ): Promise<AgencyClientItem> {
    const res = await tenantApi.post<ApiSuccessResponse<AgencyClientItem>>(
      '/agency/clients',
      payload,
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async getClientDetails(
    organizationId: string,
    clientId: string,
  ): Promise<AgencyClientDetailItem> {
    const res = await tenantApi.get<ApiSuccessResponse<AgencyClientDetailItem>>(
      `/agency/clients/${clientId}`,
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async createInvitation(
    organizationId: string,
    clientId: string,
    payload: { email: string; clientRole: ClientAccessRole },
  ): Promise<{ invitation: { id: string; email: string }; inviteToken: string }> {
    const res = await tenantApi.post<
      ApiSuccessResponse<{
        invitation: { id: string; email: string };
        inviteToken: string;
      }>
    >(
      `/agency/clients/${clientId}/invitations`,
      payload,
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async revokeInvitation(
    organizationId: string,
    clientId: string,
    invitationId: string,
  ): Promise<void> {
    await tenantApi.delete(
      `/agency/clients/${clientId}/invitations/${invitationId}`,
      orgHeader(organizationId),
    );
  },

  async listPendingClientInvitations(): Promise<PendingClientInvitationItem[]> {
    const res = await tenantApi.get<
      ApiSuccessResponse<PendingClientInvitationItem[]>
    >('/agency/invitations/pending');
    return res.data.data;
  },

  async acceptClientInvitation(token: string): Promise<{ id: string }> {
    const res = await tenantApi.post<ApiSuccessResponse<{ id: string }>>(
      '/agency/invitations/accept',
      { token },
    );
    return res.data.data;
  },

  async updateClientMembership(
    organizationId: string,
    clientId: string,
    clientMembershipId: string,
    payload: {
      clientRole?: ClientAccessRole;
      status?: MembershipStatus;
      canViewAnalytics?: boolean;
      canViewReviews?: boolean;
      canDraftReplies?: boolean;
      canPublishReplies?: boolean;
      canManageConnections?: boolean;
      canTriggerSync?: boolean;
    },
  ): Promise<void> {
    await tenantApi.patch(
      `/agency/clients/${clientId}/memberships/${clientMembershipId}`,
      payload,
      orgHeader(organizationId),
    );
  },

  async disconnectClient(
    organizationId: string,
    clientId: string,
    payload?: { reason?: string; purgeCachedContent?: boolean },
  ): Promise<{
    disconnected: boolean;
    connectionsRevoked: number;
    offboardingDueAt: string;
    offboardingCompletedAt: string;
  }> {
    const res = await tenantApi.post<
      ApiSuccessResponse<{
        disconnected: boolean;
        connectionsRevoked: number;
        offboardingDueAt: string;
        offboardingCompletedAt: string;
      }>
    >(
      `/agency/clients/${clientId}/disconnect`,
      payload ?? { purgeCachedContent: true },
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async listLocationAssignments(
    organizationId: string,
    params?: { locationId?: string; agencyClientId?: string; membershipId?: string },
  ): Promise<LocationAssignmentItem[]> {
    const res = await tenantApi.get<
      ApiSuccessResponse<LocationAssignmentItem[]>
    >('/agency/location-assignments', {
      ...orgHeader(organizationId),
      params,
    });
    return res.data.data;
  },

  async assignLocation(
    organizationId: string,
    payload: {
      locationId: string;
      membershipId?: string;
      agencyClientId?: string;
      canView?: boolean;
      canSync?: boolean;
      canDraftReply?: boolean;
      canPublishReply?: boolean;
      canManageSettings?: boolean;
    },
  ): Promise<LocationAssignmentItem> {
    const res = await tenantApi.post<ApiSuccessResponse<LocationAssignmentItem>>(
      '/agency/location-assignments',
      payload,
      orgHeader(organizationId),
    );
    return res.data.data;
  },

  async unassignLocation(
    organizationId: string,
    assignmentId: string,
  ): Promise<void> {
    await tenantApi.delete(
      `/agency/location-assignments/${assignmentId}`,
      orgHeader(organizationId),
    );
  },

  async syncClient(
    organizationId: string,
    clientId: string,
    asyncMode = false,
  ): Promise<
    | {
        agencyClientId: string;
        connectionsProcessed: number;
        accountsSynced: number;
        locationsSynced: number;
        results: Array<{
          connectionId: string;
          googleEmail: string | null;
          status: 'ok' | 'failed';
          accountsSynced: number;
          locationsSynced: number;
          error?: string;
        }>;
        warnings: string[];
      }
    | import('../types/api').SyncJobItem
  > {
    const res = await tenantApi.post<
      ApiSuccessResponse<
        | {
            agencyClientId: string;
            connectionsProcessed: number;
            accountsSynced: number;
            locationsSynced: number;
            results: Array<{
              connectionId: string;
              googleEmail: string | null;
              status: 'ok' | 'failed';
              accountsSynced: number;
              locationsSynced: number;
              error?: string;
            }>;
            warnings: string[];
          }
        | import('../types/api').SyncJobItem
      >
    >(
      `/agency/clients/${clientId}/sync`,
      { async: asyncMode },
      orgHeader(organizationId),
    );
    return res.data.data;
  },
};
