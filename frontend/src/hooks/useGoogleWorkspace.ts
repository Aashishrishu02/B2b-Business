import { useCallback } from 'react';
import { agencyApi } from '../api/agency.api';
import { googleApi } from '../api/google.api';
import { useAsyncQuery } from './useAsyncQuery';

// Shared by Dashboard and Locations. Job polling continues to read Google
// sync state directly, while user refresh and terminal jobs force new reads.
export function useGoogleWorkspace(
  orgId: string | null,
  canViewLocations: boolean,
  includeClients: boolean,
) {
  const {
    data,
    loading,
    error,
    reload: reloadGoogle,
  } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      const [status, connections] = await Promise.all([
        googleApi.getStatus(orgId),
        canViewLocations
          ? googleApi.listConnections(orgId)
          : Promise.resolve([]),
      ]);
      return { status, connections };
    },
    [orgId, canViewLocations],
    { enabled: Boolean(orgId), cacheKey: 'tenant-google-workspace' },
  );
  const {
    data: clients,
    error: clientsError,
    reload: reloadClients,
  } = useAsyncQuery(
    async () => (orgId ? agencyApi.listClients(orgId) : []),
    [orgId],
    { enabled: Boolean(orgId && includeClients), cacheKey: 'tenant-clients' },
  );
  const {
    data: syncJobs,
    error: jobsError,
    loading: syncJobsLoading,
    reload: reloadJobs,
  } = useAsyncQuery(
    async () => (orgId ? googleApi.listSyncJobs(orgId) : []),
    [orgId],
    {
      enabled: Boolean(orgId && canViewLocations),
      cacheKey: 'tenant-sync-jobs',
      staleTimeMs: 10_000,
    },
  );
  const reload = useCallback(async () => {
    await Promise.all([reloadGoogle(), reloadClients(), reloadJobs()]);
  }, [reloadGoogle, reloadClients, reloadJobs]);
  return {
    ...data,
    clients,
    syncJobs,
    loading,
    syncJobsLoading,
    error: error ?? jobsError ?? clientsError,
    reload,
  };
}
