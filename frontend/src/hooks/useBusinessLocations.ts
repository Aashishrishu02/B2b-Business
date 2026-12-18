import { useState } from 'react';
import { googleApi } from '../api/google.api';
import { platformApiService } from '../api/platform.api';
import { useAsyncQuery } from './useAsyncQuery';

// The full, unfiltered list is shared with the business Locations tab. Never
// substitute the paginated portfolio or use this list to grant permissions.
export function useBusinessLocations(businessId: string, tenant: boolean) {
  return useAsyncQuery(
    async () =>
      tenant
        ? googleApi.listLocations(businessId)
        : platformApiService.listBusinessLocations(businessId),
    [businessId, ''],
    {
      enabled: Boolean(businessId),
      cacheKey: tenant ? 'tenant-location-list' : 'biz-locations',
    },
  );
}

export interface StudioProps {
  businessId: string;
  locationId?: string | null;
  tenant?: boolean;
}

export function useStudioLocation({
  businessId,
  locationId,
  tenant = false,
}: StudioProps) {
  const { data, loading, error } = useBusinessLocations(businessId, tenant);
  const [selection, setLoc] = useState<string | null>(null);
  const locations = data ?? [];
  const requested = selection ?? locationId ?? locations[0]?.id;
  const loc = locations.some((location) => location.id === requested)
    ? requested || ''
    : '';
  return {
    businessId,
    tenant,
    locations,
    loc,
    setLoc,
    locationsLoading: loading,
    locationError: error,
  };
}
