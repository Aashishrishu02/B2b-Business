import { platformApi, tenantApi } from './client';
import type { ApiSuccessResponse } from '../types/api';
import type {
  RankingCheckFrequency,
  RankingDeviceType,
  RankingKeywordSummary,
  RankingProjectDetailResponse,
  RankingProjectListResponse,
  RankingTaskStatus,
  RankingTaskSummary,
} from '../types/ranking';

export type RankingScopeMode = 'tenant' | 'platform';

function baseUrl(mode: RankingScopeMode, organizationId: string): string {
  return mode === 'platform'
    ? `/platform/ranking/${organizationId}`
    : '/ranking';
}

function clientOf(mode: RankingScopeMode) {
  return mode === 'platform' ? platformApi : tenantApi;
}

function headersOf(mode: RankingScopeMode, organizationId: string) {
  return mode === 'platform'
    ? {}
    : { headers: { 'x-organization-id': organizationId } };
}

export interface SaveRankingProjectPayload {
  projectName: string;
  businessType: string;
  websiteDomain: string;
  locationId?: string | null;
  googleRegion?: string;
  languageCode?: string;
  countryCode?: string;
  deviceType?: RankingDeviceType;
  searchLocation: string;
  latitude?: number;
  longitude?: number;
  checkFrequency?: RankingCheckFrequency;
  timezone?: string;
  keywords?: string[];
  isActive?: boolean;
}

export const rankingApi = {
  async listProjects(
    mode: RankingScopeMode,
    organizationId: string,
    params?: {
      locationId?: string;
      deviceType?: RankingDeviceType;
      checkFrequency?: RankingCheckFrequency;
      status?: RankingTaskStatus;
      search?: string;
      page?: number;
      limit?: number;
    },
  ): Promise<RankingProjectListResponse> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<RankingProjectListResponse>
    >(`${baseUrl(mode, organizationId)}/projects`, {
      ...headersOf(mode, organizationId),
      params: {
        ...(params?.locationId ? { locationId: params.locationId } : {}),
        ...(params?.deviceType ? { deviceType: params.deviceType } : {}),
        ...(params?.checkFrequency
          ? { checkFrequency: params.checkFrequency }
          : {}),
        ...(params?.status ? { status: params.status } : {}),
        ...(params?.search?.trim() ? { search: params.search.trim() } : {}),
        ...(params?.page ? { page: params.page } : {}),
        ...(params?.limit ? { limit: params.limit } : {}),
      },
    });
    return res.data.data;
  },

  async createProject(
    mode: RankingScopeMode,
    organizationId: string,
    payload: SaveRankingProjectPayload,
  ): Promise<RankingProjectDetailResponse> {
    const res = await clientOf(mode).post<
      ApiSuccessResponse<RankingProjectDetailResponse>
    >(
      `${baseUrl(mode, organizationId)}/projects`,
      payload,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async getProjectDetail(
    mode: RankingScopeMode,
    organizationId: string,
    projectId: string,
    days: '7d' | '30d' | '90d' = '30d',
  ): Promise<RankingProjectDetailResponse> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<RankingProjectDetailResponse>
    >(`${baseUrl(mode, organizationId)}/projects/${projectId}`, {
      ...headersOf(mode, organizationId),
      params: { days },
    });
    return res.data.data;
  },

  async updateProject(
    mode: RankingScopeMode,
    organizationId: string,
    projectId: string,
    payload: Partial<SaveRankingProjectPayload>,
  ): Promise<RankingProjectDetailResponse> {
    const res = await clientOf(mode).patch<
      ApiSuccessResponse<RankingProjectDetailResponse>
    >(
      `${baseUrl(mode, organizationId)}/projects/${projectId}`,
      payload,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async deleteProject(
    mode: RankingScopeMode,
    organizationId: string,
    projectId: string,
  ): Promise<{ deleted: boolean }> {
    const res = await clientOf(mode).delete<
      ApiSuccessResponse<{ deleted: boolean }>
    >(
      `${baseUrl(mode, organizationId)}/projects/${projectId}`,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async addKeywords(
    mode: RankingScopeMode,
    organizationId: string,
    projectId: string,
    keywords: string[],
  ): Promise<RankingKeywordSummary[]> {
    const res = await clientOf(mode).post<
      ApiSuccessResponse<RankingKeywordSummary[]>
    >(
      `${baseUrl(mode, organizationId)}/projects/${projectId}/keywords`,
      { keywords },
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async removeKeyword(
    mode: RankingScopeMode,
    organizationId: string,
    projectId: string,
    keywordId: string,
  ): Promise<{ deleted: boolean }> {
    const res = await clientOf(mode).delete<
      ApiSuccessResponse<{ deleted: boolean }>
    >(
      `${baseUrl(mode, organizationId)}/projects/${projectId}/keywords/${keywordId}`,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async triggerCheck(
    mode: RankingScopeMode,
    organizationId: string,
    projectId: string,
  ): Promise<RankingTaskSummary> {
    const res = await clientOf(mode).post<
      ApiSuccessResponse<RankingTaskSummary>
    >(
      `${baseUrl(mode, organizationId)}/projects/${projectId}/check`,
      {},
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async downloadExportCsv(
    mode: RankingScopeMode,
    organizationId: string,
    projectId: string,
    filenameFallback: string,
  ): Promise<void> {
    const res = await clientOf(mode).get<Blob>(
      `${baseUrl(mode, organizationId)}/projects/${projectId}/export`,
      {
        ...headersOf(mode, organizationId),
        responseType: 'blob',
      },
    );
    const blob =
      res.data instanceof Blob
        ? res.data
        : new Blob([res.data], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filenameFallback}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
