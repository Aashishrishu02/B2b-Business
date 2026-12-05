import { billingApi } from '../api/billing.api';
import { organizationsApi } from '../api/organizations.api';
import type {
  OrganizationWithCounts,
  Subscription,
  UsageSummary,
} from '../types/api';
import { useAsyncQuery } from './useAsyncQuery';

export interface OrganizationOverviewData {
  details: OrganizationWithCounts | null;
  subscription: Subscription | null;
  usage: UsageSummary | null;
}

export function useOrganizationOverview(organizationId: string | null) {
  const { data, loading, error, reload } = useAsyncQuery<OrganizationOverviewData>(
    async () => {
      if (!organizationId) {
        return { details: null, subscription: null, usage: null };
      }
      const [details, subscription, usage] = await Promise.all([
        organizationsApi.getOrganizationDetails(organizationId),
        billingApi.getOrganizationSubscription(organizationId),
        billingApi.getOrganizationUsage(organizationId),
      ]);
      return { details, subscription, usage };
    },
    [organizationId],
    { enabled: Boolean(organizationId) },
  );

  return {
    details: data?.details ?? null,
    subscription: data?.subscription ?? null,
    usage: data?.usage ?? null,
    loading,
    error,
    reload,
  };
}
