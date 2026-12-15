import { useAuth } from '../contexts/auth-context';
import { hasTenantPermission, PERMISSION_KEYS } from '../constants/permissions';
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
  const { activeOrg } = useAuth();
  const permissions = activeOrg?.membership.effectivePermissions;
  const canViewBusiness = hasTenantPermission(permissions, PERMISSION_KEYS.BUSINESSES_VIEW);
  const canViewSubscription = hasTenantPermission(permissions, PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION);
  const canViewUsage = hasTenantPermission(permissions, PERMISSION_KEYS.DASHBOARD_VIEW);
  const { data, loading, error, reload } = useAsyncQuery<OrganizationOverviewData>(
    async () => {
      if (!organizationId) {
        return { details: null, subscription: null, usage: null };
      }
      const [details, subscription, usage] = await Promise.all([
        canViewBusiness ? organizationsApi.getOrganizationDetails(organizationId) : Promise.resolve(null),
        canViewSubscription ? billingApi.getOrganizationSubscription(organizationId) : Promise.resolve(null),
        canViewUsage ? billingApi.getOrganizationUsage(organizationId) : Promise.resolve(null),
      ]);
      return { details, subscription, usage };
    },
    [organizationId, canViewBusiness, canViewSubscription, canViewUsage],
    { enabled: Boolean(organizationId), cacheKey: 'org-overview' },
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
