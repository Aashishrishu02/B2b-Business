import { platformApi, tenantApi } from './client';
import type { ApiSuccessResponse } from '../types/api';
import type {
  SearchConsoleDatePreset,
  SearchConsoleDimension,
  SearchConsoleDimensionResponse,
  SearchConsoleDiscoveredSite,
  SearchConsoleOverviewResponse,
  SearchConsolePropertySummary,
  SearchConsoleSearchType,
  SearchConsoleSortField,
  SearchConsoleStatusResponse,
} from '../types/search-console';

export type SearchConsoleScopeMode = 'tenant' | 'platform';

function baseUrl(mode: SearchConsoleScopeMode, organizationId: string): string {
  return mode === 'platform'
    ? `/platform/search-console/${organizationId}`
    : '/search-console';
}

function clientOf(mode: SearchConsoleScopeMode) {
  return mode === 'platform' ? platformApi : tenantApi;
}

function headersOf(mode: SearchConsoleScopeMode, organizationId: string) {
  return mode === 'platform'
    ? {}
    : { headers: { 'x-organization-id': organizationId } };
}

export interface SearchConsoleQueryParams {
  propertyMappingId?: string;
  locationId?: string;
  days?: SearchConsoleDatePreset;
  from?: string;
  to?: string;
  searchType?: SearchConsoleSearchType;
  includeFreshData?: boolean;
  queryFilter?: string;
  pageFilter?: string;
  countryFilter?: string;
  deviceFilter?: 'DESKTOP' | 'MOBILE' | 'TABLET';
  refresh?: boolean;
}

function buildFilterParams(params: SearchConsoleQueryParams) {
  return {
    ...(params.propertyMappingId
      ? { propertyMappingId: params.propertyMappingId }
      : {}),
    ...(params.locationId ? { locationId: params.locationId } : {}),
    ...(params.days ? { days: params.days } : {}),
    ...(params.from ? { from: params.from } : {}),
    ...(params.to ? { to: params.to } : {}),
    ...(params.searchType ? { searchType: params.searchType } : {}),
    ...(params.includeFreshData ? { includeFreshData: 'true' } : {}),
    ...(params.queryFilter?.trim()
      ? { queryFilter: params.queryFilter.trim() }
      : {}),
    ...(params.pageFilter?.trim()
      ? { pageFilter: params.pageFilter.trim() }
      : {}),
    ...(params.countryFilter?.trim()
      ? { countryFilter: params.countryFilter.trim() }
      : {}),
    ...(params.deviceFilter ? { deviceFilter: params.deviceFilter } : {}),
    ...(params.refresh ? { refresh: 'true' } : {}),
  };
}

export const searchConsoleApi = {
  async getStatus(
    mode: SearchConsoleScopeMode,
    organizationId: string,
  ): Promise<SearchConsoleStatusResponse> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<SearchConsoleStatusResponse>
    >(`${baseUrl(mode, organizationId)}/status`, headersOf(mode, organizationId));
    return res.data.data;
  },

  async getAuthorizationUrl(
    mode: SearchConsoleScopeMode,
    organizationId: string,
    params?: { connectionId?: string; returnPath?: string },
  ): Promise<{ authorizationUrl: string; expiresInSeconds: number }> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<{ authorizationUrl: string; expiresInSeconds: number }>
    >(`${baseUrl(mode, organizationId)}/connect`, {
      ...headersOf(mode, organizationId),
      params,
    });
    return res.data.data;
  },

  async discoverSites(
    mode: SearchConsoleScopeMode,
    organizationId: string,
    connectionId?: string,
  ): Promise<SearchConsoleDiscoveredSite[]> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<SearchConsoleDiscoveredSite[]>
    >(`${baseUrl(mode, organizationId)}/discover`, {
      ...headersOf(mode, organizationId),
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data.data;
  },

  async mapProperty(
    mode: SearchConsoleScopeMode,
    organizationId: string,
    payload: {
      connectionId: string;
      siteUrl: string;
      displayName?: string;
      locationId?: string | null;
      isDefault?: boolean;
    },
  ): Promise<SearchConsolePropertySummary> {
    const res = await clientOf(mode).post<
      ApiSuccessResponse<SearchConsolePropertySummary>
    >(
      `${baseUrl(mode, organizationId)}/properties`,
      payload,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async updatePropertyMapping(
    mode: SearchConsoleScopeMode,
    organizationId: string,
    propertyMappingId: string,
    payload: {
      locationId?: string | null;
      isDefault?: boolean;
      isActive?: boolean;
    },
  ): Promise<SearchConsolePropertySummary> {
    const res = await clientOf(mode).patch<
      ApiSuccessResponse<SearchConsolePropertySummary>
    >(
      `${baseUrl(mode, organizationId)}/properties/${propertyMappingId}`,
      payload,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async deletePropertyMapping(
    mode: SearchConsoleScopeMode,
    organizationId: string,
    propertyMappingId: string,
  ): Promise<{ deleted: boolean }> {
    const res = await clientOf(mode).delete<
      ApiSuccessResponse<{ deleted: boolean }>
    >(
      `${baseUrl(mode, organizationId)}/properties/${propertyMappingId}`,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async getOverview(
    mode: SearchConsoleScopeMode,
    organizationId: string,
    params: SearchConsoleQueryParams,
  ): Promise<SearchConsoleOverviewResponse> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<SearchConsoleOverviewResponse>
    >(`${baseUrl(mode, organizationId)}/overview`, {
      ...headersOf(mode, organizationId),
      params: buildFilterParams(params),
    });
    return res.data.data;
  },

  async getDimensionBreakdown(
    mode: SearchConsoleScopeMode,
    organizationId: string,
    params: SearchConsoleQueryParams & {
      dimension: SearchConsoleDimension;
      search?: string;
      sortBy?: SearchConsoleSortField;
      sortDir?: 'asc' | 'desc';
      page?: number;
      limit?: number;
    },
  ): Promise<SearchConsoleDimensionResponse> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<SearchConsoleDimensionResponse>
    >(`${baseUrl(mode, organizationId)}/breakdown`, {
      ...headersOf(mode, organizationId),
      params: {
        ...buildFilterParams(params),
        dimension: params.dimension,
        ...(params.search?.trim() ? { search: params.search.trim() } : {}),
        ...(params.sortBy ? { sortBy: params.sortBy } : {}),
        ...(params.sortDir ? { sortDir: params.sortDir } : {}),
        ...(params.page ? { page: params.page } : {}),
        ...(params.limit ? { limit: params.limit } : {}),
      },
    });
    return res.data.data;
  },
};
