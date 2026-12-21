import { platformApi, tenantApi } from './client';
import type { ApiSuccessResponse } from '../types/api';

export interface LocationGroup {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  color: string | null;
  locationCount: number;
  locationIds: string[];
  locations: Array<{ id: string; name: string }>;
}

function getClient(isPlatform: boolean, organizationId: string) {
  return isPlatform
    ? { api: platformApi, base: `/platform/organizations/${organizationId}/location-groups` }
    : { api: tenantApi, base: '/location-groups' };
}

export const locationGroupsApi = {
  async list(isPlatform: boolean, organizationId: string) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.get<ApiSuccessResponse<LocationGroup[]>>(base);
    return res.data.data;
  },
  async create(
    isPlatform: boolean,
    organizationId: string,
    payload: { name: string; description?: string; color?: string },
  ) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.post<ApiSuccessResponse<LocationGroup>>(base, payload);
    return res.data.data;
  },
  async update(
    isPlatform: boolean,
    organizationId: string,
    groupId: string,
    payload: { name?: string; description?: string; color?: string },
  ) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.patch<ApiSuccessResponse<LocationGroup>>(`${base}/${groupId}`, payload);
    return res.data.data;
  },
  async remove(isPlatform: boolean, organizationId: string, groupId: string) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.delete<ApiSuccessResponse<{ deleted: boolean }>>(`${base}/${groupId}`);
    return res.data.data;
  },
  async setLocations(
    isPlatform: boolean,
    organizationId: string,
    groupId: string,
    locationIds: string[],
  ) {
    const { api, base } = getClient(isPlatform, organizationId);
    const res = await api.put<ApiSuccessResponse<{ groupId: string; locationIds: string[]; locationCount: number }>>(
      `${base}/${groupId}/locations`,
      { locationIds },
    );
    return res.data.data;
  },
};
