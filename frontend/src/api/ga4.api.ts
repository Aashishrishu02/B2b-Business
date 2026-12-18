import { platformApi, tenantApi } from './client';
import type { ApiSuccessResponse } from '../types/api';
import type {
  Ga4DatePreset,
  Ga4DiscoveredProperty,
  Ga4PropertySummary,
  Ga4RealtimeResponse,
  Ga4ReportResponse,
  Ga4StatusResponse,
} from '../types/ga4';

export type Ga4ScopeMode = 'tenant' | 'platform';

function baseUrl(mode: Ga4ScopeMode, organizationId: string): string {
  return mode === 'platform' ? `/platform/ga4/${organizationId}` : '/ga4';
}

function clientOf(mode: Ga4ScopeMode) {
  return mode === 'platform' ? platformApi : tenantApi;
}

function headersOf(mode: Ga4ScopeMode, organizationId: string) {
  return mode === 'platform'
    ? {}
    : { headers: { 'x-organization-id': organizationId } };
}

export const ga4Api = {
  async getStatus(
    mode: Ga4ScopeMode,
    organizationId: string,
  ): Promise<Ga4StatusResponse> {
    const res = await clientOf(mode).get<ApiSuccessResponse<Ga4StatusResponse>>(
      `${baseUrl(mode, organizationId)}/status`,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async getAuthorizationUrl(
    mode: Ga4ScopeMode,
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

  async discoverProperties(
    mode: Ga4ScopeMode,
    organizationId: string,
    connectionId?: string,
  ): Promise<Ga4DiscoveredProperty[]> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<Ga4DiscoveredProperty[]>
    >(`${baseUrl(mode, organizationId)}/discover`, {
      ...headersOf(mode, organizationId),
      params: connectionId ? { connectionId } : undefined,
    });
    return res.data.data;
  },

  async mapProperty(
    mode: Ga4ScopeMode,
    organizationId: string,
    payload: {
      connectionId: string;
      propertyId: string;
      displayName?: string;
      locationId?: string | null;
      isDefault?: boolean;
    },
  ): Promise<Ga4PropertySummary> {
    const res = await clientOf(mode).post<
      ApiSuccessResponse<Ga4PropertySummary>
    >(
      `${baseUrl(mode, organizationId)}/properties`,
      payload,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async updatePropertyMapping(
    mode: Ga4ScopeMode,
    organizationId: string,
    propertyMappingId: string,
    payload: {
      locationId?: string | null;
      isDefault?: boolean;
      isActive?: boolean;
    },
  ): Promise<Ga4PropertySummary> {
    const res = await clientOf(mode).patch<
      ApiSuccessResponse<Ga4PropertySummary>
    >(
      `${baseUrl(mode, organizationId)}/properties/${propertyMappingId}`,
      payload,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async deletePropertyMapping(
    mode: Ga4ScopeMode,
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

  async getReport(
    mode: Ga4ScopeMode,
    organizationId: string,
    params: {
      propertyMappingId?: string;
      locationId?: string;
      days?: Ga4DatePreset;
      from?: string;
      to?: string;
      refresh?: boolean;
    },
  ): Promise<Ga4ReportResponse> {
    const res = await clientOf(mode).get<ApiSuccessResponse<Ga4ReportResponse>>(
      `${baseUrl(mode, organizationId)}/report`,
      {
        ...headersOf(mode, organizationId),
        params: {
          ...(params.propertyMappingId
            ? { propertyMappingId: params.propertyMappingId }
            : {}),
          ...(params.locationId ? { locationId: params.locationId } : {}),
          ...(params.days ? { days: params.days } : {}),
          ...(params.from ? { from: params.from } : {}),
          ...(params.to ? { to: params.to } : {}),
          ...(params.refresh ? { refresh: 'true' } : {}),
        },
      },
    );
    return res.data.data;
  },

  async getRealtime(
    mode: Ga4ScopeMode,
    organizationId: string,
    params: {
      propertyMappingId?: string;
      locationId?: string;
      refresh?: boolean;
    },
  ): Promise<Ga4RealtimeResponse> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<Ga4RealtimeResponse>
    >(`${baseUrl(mode, organizationId)}/realtime`, {
      ...headersOf(mode, organizationId),
      params: {
        ...(params.propertyMappingId
          ? { propertyMappingId: params.propertyMappingId }
          : {}),
        ...(params.locationId ? { locationId: params.locationId } : {}),
        ...(params.refresh ? { refresh: 'true' } : {}),
      },
    });
    return res.data.data;
  },
};
