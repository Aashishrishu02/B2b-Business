import { platformApi, publicApi } from './client';
import type {
  ApiSuccessResponse,
  AssignableLocationItem,
  AuditLogEntry,
  BusinessLocationAssignmentInput,
  BusinessReviewItem,
  GoogleConnectionStatus,
  ManagedAccountKind,
  ManagedUserDetail,
  ManagedUserSummary,
  Organization,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  PaginationMeta,
  PermissionCatalogResponse,
  Plan,
  PlanInterval,
  PlatformAdminProfile,
  PlatformAuthResponse,
  PlatformBusinessAnalytics,
  PlatformBusinessLocationItem,
  PlatformBusinessMediaItem,
  PlatformBusinessMembersPayload,
  PlatformBusinessOverview,
  PlatformBusinessPostItem,
  PlatformBusinessSubscriptionPayload,
  PlatformConfigItem,
  PlatformDatePreset,
  PlatformLocationPortfolioItem,
  PlatformOrganizationItem,
  PlatformOverview,
  PlatformRole,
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

export interface CreatePlatformBusinessPayload {
  name: string;
  slug?: string;
  type?: OrganizationType;
  category?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  websiteUrl?: string;
  city?: string;
  country?: string;
  notes?: string;
}

export interface UpdatePlatformBusinessPayload {
  name?: string;
  type?: OrganizationType;
  status?: OrganizationStatus;
  category?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  websiteUrl?: string;
  city?: string;
  country?: string;
  notes?: string;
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

  async getOverview(params?: {
    organizationId?: string;
    locationId?: string;
    businessStatus?: OrganizationStatus;
    googleConnectionStatus?: GoogleConnectionStatus;
    locationSearch?: string;
    datePreset?: PlatformDatePreset;
    startDate?: string;
    endDate?: string;
  }): Promise<PlatformOverview> {
    const res =
      await platformApi.get<ApiSuccessResponse<PlatformOverview>>(
        '/platform/overview',
        { params },
      );
    return res.data.data;
  },

  async listLocations(params?: {
    page?: number;
    limit?: number;
    organizationId?: string;
    businessStatus?: OrganizationStatus;
    googleConnectionStatus?: GoogleConnectionStatus;
    search?: string;
  }, signal?: AbortSignal): Promise<{
    items: PlatformLocationPortfolioItem[];
    meta?: PaginationMeta;
  }> {
    const res = await platformApi.get<
      ApiSuccessResponse<PlatformLocationPortfolioItem[]>
    >('/platform/locations', { params, signal });
    return {
      items: res.data.data,
      meta: res.data.meta,
    };
  },

  async listOrganizations(params?: {
    page?: number;
    limit?: number;
    status?: OrganizationStatus;
    type?: OrganizationType;
    googleConnectionStatus?: GoogleConnectionStatus;
    locationSearch?: string;
    search?: string;
  }): Promise<{ items: PlatformOrganizationItem[]; meta?: PaginationMeta }> {
    const res = await platformApi.get<
      ApiSuccessResponse<PlatformOrganizationItem[]>
    >('/platform/organizations', { params });
    return {
      items: res.data.data,
      meta: res.data.meta,
    };
  },

  async createBusiness(
    payload: CreatePlatformBusinessPayload,
  ): Promise<Organization> {
    const res = await platformApi.post<ApiSuccessResponse<Organization>>(
      '/platform/organizations',
      payload,
    );
    return res.data.data;
  },

  async updateBusiness(
    organizationId: string,
    payload: UpdatePlatformBusinessPayload,
  ): Promise<Organization> {
    const res = await platformApi.patch<ApiSuccessResponse<Organization>>(
      `/platform/organizations/${organizationId}`,
      payload,
    );
    return res.data.data;
  },

  async getBusinessOverview(
    organizationId: string,
    params?: { locationId?: string },
  ): Promise<PlatformBusinessOverview> {
    const res = await platformApi.get<
      ApiSuccessResponse<PlatformBusinessOverview>
    >(`/platform/organizations/${organizationId}`, { params });
    return res.data.data;
  },

  async listBusinessLocations(
    organizationId: string,
    params?: { search?: string; googleAccountId?: string; isActive?: boolean },
  ): Promise<PlatformBusinessLocationItem[]> {
    const res = await platformApi.get<
      ApiSuccessResponse<PlatformBusinessLocationItem[]>
    >(`/platform/organizations/${organizationId}/locations`, { params });
    return res.data.data;
  },

  async listBusinessReviews(
    organizationId: string,
    params?: {
      page?: number;
      limit?: number;
      locationId?: string;
      rating?: number;
      status?: string;
      unansweredOnly?: boolean;
      search?: string;
    },
  ): Promise<{ items: BusinessReviewItem[]; meta?: PaginationMeta }> {
    const res = await platformApi.get<
      ApiSuccessResponse<BusinessReviewItem[]>
    >(`/platform/organizations/${organizationId}/reviews`, { params });
    return {
      items: res.data.data,
      meta: res.data.meta,
    };
  },

  async listBusinessPosts(
    organizationId: string,
    params?: { page?: number; limit?: number; locationId?: string; state?: string },
  ): Promise<{ items: PlatformBusinessPostItem[]; meta?: PaginationMeta }> {
    const res = await platformApi.get<
      ApiSuccessResponse<PlatformBusinessPostItem[]>
    >(`/platform/organizations/${organizationId}/posts`, { params });
    return {
      items: res.data.data,
      meta: res.data.meta,
    };
  },

  async listBusinessMedia(
    organizationId: string,
    params?: {
      page?: number;
      limit?: number;
      locationId?: string;
      mediaFormat?: string;
    },
  ): Promise<{ items: PlatformBusinessMediaItem[]; meta?: PaginationMeta }> {
    const res = await platformApi.get<
      ApiSuccessResponse<PlatformBusinessMediaItem[]>
    >(`/platform/organizations/${organizationId}/media`, { params });
    return {
      items: res.data.data,
      meta: res.data.meta,
    };
  },

  async getBusinessAnalytics(
    organizationId: string,
    params?: {
      locationId?: string;
      datePreset?: PlatformDatePreset;
      startDate?: string;
      endDate?: string;
    },
  ): Promise<PlatformBusinessAnalytics> {
    const res = await platformApi.get<
      ApiSuccessResponse<PlatformBusinessAnalytics>
    >(`/platform/organizations/${organizationId}/analytics`, { params });
    return res.data.data;
  },

  async listBusinessMembers(
    organizationId: string,
  ): Promise<PlatformBusinessMembersPayload> {
    const res = await platformApi.get<
      ApiSuccessResponse<PlatformBusinessMembersPayload>
    >(`/platform/organizations/${organizationId}/members`);
    return res.data.data;
  },

  async getBusinessSubscription(
    organizationId: string,
  ): Promise<PlatformBusinessSubscriptionPayload> {
    const res = await platformApi.get<
      ApiSuccessResponse<PlatformBusinessSubscriptionPayload>
    >(`/platform/organizations/${organizationId}/subscription`);
    return res.data.data;
  },

  async listBusinessAuditLogs(
    organizationId: string,
    params?: {
      page?: number;
      limit?: number;
      action?: string;
      resourceType?: string;
    },
  ): Promise<{ items: AuditLogEntry[]; meta?: PaginationMeta }> {
    const res = await platformApi.get<ApiSuccessResponse<AuditLogEntry[]>>(
      `/platform/organizations/${organizationId}/audit-logs`,
      { params },
    );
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

  async changePassword(payload: {
    currentPassword: string;
    newPassword: string;
  }): Promise<{ revokedSessionsCount: number; mustChangePassword: boolean }> {
    const res = await platformApi.post<
      ApiSuccessResponse<{
        revokedSessionsCount: number;
        mustChangePassword: boolean;
      }>
    >('/platform/me/change-password', payload);
    return res.data.data;
  },

  async getPermissionCatalog(): Promise<PermissionCatalogResponse> {
    const res = await platformApi.get<
      ApiSuccessResponse<PermissionCatalogResponse>
    >('/platform/permissions/catalog');
    return res.data.data;
  },

  async listManagedUsers(params?: {
    page?: number;
    limit?: number;
    search?: string;
    accountKind?: 'ALL' | ManagedAccountKind;
    status?: 'ALL' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
    organizationId?: string;
  }): Promise<{ items: ManagedUserSummary[]; meta?: PaginationMeta }> {
    const res = await platformApi.get<
      ApiSuccessResponse<ManagedUserSummary[]>
    >('/platform/users', { params });
    return {
      items: res.data.data,
      meta: res.data.meta,
    };
  },

  async listAssignableLocations(
    organizationId: string,
  ): Promise<AssignableLocationItem[]> {
    const res = await platformApi.get<
      ApiSuccessResponse<AssignableLocationItem[]>
    >(`/platform/users/organizations/${organizationId}/locations`);
    return res.data.data;
  },

  async createManagedUser(payload: {
    name: string;
    email: string;
    temporaryPassword: string;
    accountKind: ManagedAccountKind;
    role: OrganizationRole | PlatformRole;
    status?: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
    assignedBusinessIds?: string[];
    businessAssignments?: BusinessLocationAssignmentInput[];
    selectedPermissions?: string[];
  }): Promise<ManagedUserDetail> {
    const res = await platformApi.post<ApiSuccessResponse<ManagedUserDetail>>(
      '/platform/users',
      payload,
    );
    return res.data.data;
  },

  async getManagedUserDetails(
    kind: ManagedAccountKind,
    userId: string,
  ): Promise<ManagedUserDetail> {
    const res = await platformApi.get<ApiSuccessResponse<ManagedUserDetail>>(
      `/platform/users/${kind}/${userId}`,
    );
    return res.data.data;
  },

  async updateManagedUser(
    kind: ManagedAccountKind,
    userId: string,
    payload: {
      name?: string;
      role?: OrganizationRole | PlatformRole;
      status?: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
      assignedBusinessIds?: string[];
      businessAssignments?: BusinessLocationAssignmentInput[];
      selectedPermissions?: string[];
      temporaryPassword?: string;
    },
  ): Promise<ManagedUserDetail> {
    const res = await platformApi.patch<ApiSuccessResponse<ManagedUserDetail>>(
      `/platform/users/${kind}/${userId}`,
      payload,
    );
    return res.data.data;
  },

  async revokeManagedUserAccess(
    kind: ManagedAccountKind,
    userId: string,
    payload: { organizationId?: string; revokeAll?: boolean },
  ): Promise<{ revoked: boolean; mode: 'SINGLE' | 'ALL' }> {
    const res = await platformApi.post<
      ApiSuccessResponse<{ revoked: boolean; mode: 'SINGLE' | 'ALL' }>
    >(`/platform/users/${kind}/${userId}/revoke-access`, payload);
    return res.data.data;
  },

  async getSuperAdminGoogleStatus(): Promise<{
    configured: boolean;
    redirectUriConfigured: boolean;
  }> {
    const res = await platformApi.get<
      ApiSuccessResponse<{ configured: boolean; redirectUriConfigured: boolean }>
    >('/platform/auth/google/status');
    return res.data.data;
  },

  async startSuperAdminGoogleLogin(returnPath = '/dashboard'): Promise<{
    authorizationUrl: string;
    expiresInSeconds: number;
  }> {
    const res = await platformApi.get<
      ApiSuccessResponse<{ authorizationUrl: string; expiresInSeconds: number }>
    >('/platform/auth/google', {
      params: { returnPath },
    });
    return res.data.data;
  },

  async exchangeSuperAdminGoogleCode(code: string): Promise<{
    admin: PlatformAdminProfile;
    tokens: {
      accessToken: string;
      refreshToken: string;
      tokenType: 'Bearer';
      expiresIn: number;
    };
    gbpAuthorization: {
      granted: boolean;
      status: 'SYNC_QUEUED' | 'SCOPE_DECLINED' | 'SYNC_QUEUE_ERROR' | 'UP_TO_DATE';
      connectionId?: string;
      syncJobId?: string;
      message: string;
    };
    returnPath: string;
  }> {
    const res = await platformApi.post<
      ApiSuccessResponse<{
        admin: PlatformAdminProfile;
        tokens: {
          accessToken: string;
          refreshToken: string;
          tokenType: 'Bearer';
          expiresIn: number;
        };
        gbpAuthorization: {
          granted: boolean;
          status: 'SYNC_QUEUED' | 'SCOPE_DECLINED' | 'SYNC_QUEUE_ERROR' | 'UP_TO_DATE';
          connectionId?: string;
          syncJobId?: string;
          message: string;
        };
        returnPath: string;
      }>
    >('/platform/auth/google/exchange', { code });
    return res.data.data;
  },

  async listGoogleConnections(): Promise<{
    connections: Array<{
      id: string;
      organizationId: string;
      googleSubjectId: string;
      googleEmail: string | null;
      status: 'ACTIVE' | 'REAUTH_REQUIRED' | 'DISCONNECTED';
      syncHealth?: 'SYNCED' | 'PARTIAL' | 'CONNECTED' | 'SYNCING' | 'FAILED' | 'DISCONNECTED' | 'PERMISSION_REQUIRED';
      syncHealthLabel?: string;
      unresolvedScopes?: string[];
      succeededScopes?: string[];
      lastError: string | null;
      connectedAt: string;
      lastRefreshedAt: string | null;
      lastSyncedAt: string | null;
      scopes: string[];
      accountsCount: number;
      organization: {
        id: string;
        name: string;
        slug: string;
        status: string;
      };
    }>;
    recentJobs: Array<{
      id: string;
      organizationId: string;
      googleConnectionId: string | null;
      jobType: string;
      status: string;
      errorMessage: string | null;
      startedAt: string | null;
      completedAt: string | null;
      createdAt: string;
      superseded?: boolean;
      supersededByJobId?: string | null;
      metadata?: {
        attempt?: number;
        maxAttempts?: number;
        retryScheduled?: boolean;
        retryAfterSeconds?: number;
        nextRetryAt?: string;
        targetScopes?: string[];
        scopeSummary?: {
          succeededScopes?: string[];
          failedScopes?: string[];
          scopeErrors?: Record<string, string>;
        };
      };
    }>;
  }> {
    const res = await platformApi.get<
      ApiSuccessResponse<{
        connections: Array<{
          id: string;
          organizationId: string;
          googleSubjectId: string;
          googleEmail: string | null;
          status: 'ACTIVE' | 'REAUTH_REQUIRED' | 'DISCONNECTED';
          syncHealth?: 'SYNCED' | 'PARTIAL' | 'CONNECTED' | 'SYNCING' | 'FAILED' | 'DISCONNECTED' | 'PERMISSION_REQUIRED';
          syncHealthLabel?: string;
          unresolvedScopes?: string[];
          succeededScopes?: string[];
          lastError: string | null;
          connectedAt: string;
          lastRefreshedAt: string | null;
          lastSyncedAt: string | null;
          scopes: string[];
          accountsCount: number;
          organization: {
            id: string;
            name: string;
            slug: string;
            status: string;
          };
        }>;
        recentJobs: Array<{
          id: string;
          organizationId: string;
          googleConnectionId: string | null;
          jobType: string;
          status: string;
          errorMessage: string | null;
          startedAt: string | null;
          completedAt: string | null;
          createdAt: string;
          superseded?: boolean;
          supersededByJobId?: string | null;
          metadata?: {
            attempt?: number;
            maxAttempts?: number;
            retryScheduled?: boolean;
            retryAfterSeconds?: number;
            nextRetryAt?: string;
            targetScopes?: string[];
            scopeSummary?: {
              succeededScopes?: string[];
              failedScopes?: string[];
              scopeErrors?: Record<string, string>;
            };
          };
        }>;
      }>
    >('/platform/google/connections');
    return res.data.data;
  },

  async connectGoogleAccount(params?: {
    organizationId?: string;
    reconnectConnectionId?: string;
    returnPath?: string;
  }): Promise<{ authorizationUrl: string; expiresInSeconds: number }> {
    const res = await platformApi.get<
      ApiSuccessResponse<{ authorizationUrl: string; expiresInSeconds: number }>
    >('/platform/google/connect', { params });
    return res.data.data;
  },

  async syncAllGoogleConnections(connectionId?: string): Promise<{
    totalConnections: number;
    queuedCount: number;
    jobs: Array<{
      connectionId: string;
      organizationId: string;
      googleEmail: string | null;
      syncJobId?: string;
      deduplicated?: boolean;
      error?: string;
    }>;
  }> {
    const res = await platformApi.post<
      ApiSuccessResponse<{
        totalConnections: number;
        queuedCount: number;
        jobs: Array<{
          connectionId: string;
          organizationId: string;
          googleEmail: string | null;
          syncJobId?: string;
          deduplicated?: boolean;
          error?: string;
        }>;
      }>
    >('/platform/google/sync-all', connectionId ? { connectionId } : {});
    return res.data.data;
  },

  async retryFailedGoogleSync(params?: {
    connectionId?: string;
    jobId?: string;
  }): Promise<{
    totalConnections: number;
    queuedCount: number;
    jobs: Array<{
      connectionId: string;
      organizationId: string;
      googleEmail: string | null;
      syncJobId?: string;
      deduplicated?: boolean;
      targetScopes?: unknown;
      error?: string;
    }>;
  }> {
    const res = await platformApi.post<
      ApiSuccessResponse<{
        totalConnections: number;
        queuedCount: number;
        jobs: Array<{
          connectionId: string;
          organizationId: string;
          googleEmail: string | null;
          syncJobId?: string;
          deduplicated?: boolean;
          targetScopes?: unknown;
          error?: string;
        }>;
      }>
    >('/platform/google/sync-retry-failed', params ?? {});
    return res.data.data;
  },
};
