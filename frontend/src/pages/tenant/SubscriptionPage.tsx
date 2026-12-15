import { CreditCard, Layers, RefreshCw } from 'lucide-react';
import { billingApi } from '../../api/billing.api';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { LoadingState } from '../../components/ui/LoadingState';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import type { UsageMetricType } from '../../types/api';

const metricLabels: Record<UsageMetricType, string> = {
  CONNECTED_GOOGLE_ACCOUNTS: 'Connected Google Accounts',
  MANAGED_LOCATIONS: 'Managed Locations',
  LOCATIONS_PER_CLIENT: 'Locations per Client',
  AGENCY_CLIENTS: 'Agency Clients',
  REVIEWS_PROCESSED: 'Reviews Processed',
  AI_RESPONSES_GENERATED: 'AI Responses Generated',
  API_OPERATIONS: 'API Operations',
};

export function SubscriptionPage() {
  const { activeOrg, canManageOrg } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;

  const { data, loading, error, reload } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      const [subscription, usage, plans, billingStatus] = await Promise.all([
        billingApi.getOrganizationSubscription(orgId),
        billingApi.getOrganizationUsage(orgId),
        billingApi.listPlans(),
        canManageOrg
          ? billingApi.getOrganizationBillingStatus(orgId)
          : Promise.resolve(null),
      ]);
      return { subscription, usage, plans, billingStatus };
    },
    [orgId, canManageOrg],
    { enabled: Boolean(orgId), cacheKey: 'tenant-subscription' },
  );

  if (loading && !data) {
    return <LoadingState label="Loading subscription and quota details..." />;
  }

  const subscription = data?.subscription ?? null;
  const usage = data?.usage ?? null;
  const plans = data?.plans ?? [];
  const billingStatus = data?.billingStatus ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
            Subscription &amp; Usage
          </h1>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Current plan entitlements, metered usage limits, and available SaaS
            tiers.
          </p>
        </div>

        <Button variant="secondary" size="sm" onClick={() => void reload()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      {billingStatus && !billingStatus.paymentGateway.configured && (
        <Alert tone="info" title="Payment gateway status">
          {billingStatus.paymentGateway.message} Subscriptions are currently
          managed by Platform Administration.
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Active Subscription</CardTitle>
            <CardDescription>
              Assigned subscription record for {activeOrg?.organization.name}.
            </CardDescription>
          </div>
          {subscription && (
            <Badge
              tone={subscription.status === 'ACTIVE' ? 'success' : 'info'}
            >
              {subscription.status}
            </Badge>
          )}
        </CardHeader>
        <CardContent>
          {subscription ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-[11px] font-medium text-[#6B7280]">Plan</p>
                <p className="mt-1 text-sm font-semibold text-[#17181C]">
                  {subscription.plan.name}
                </p>
                <p className="text-xs text-[#6B7280]">
                  {subscription.plan.code} · {subscription.plan.interval}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-[#6B7280]">
                  Current Period Start
                </p>
                <p className="mt-1 text-sm font-medium text-[#17181C]">
                  {new Date(subscription.currentPeriodStart).toLocaleDateString()}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-[#6B7280]">
                  Current Period End
                </p>
                <p className="mt-1 text-sm font-medium text-[#17181C]">
                  {new Date(subscription.currentPeriodEnd).toLocaleDateString()}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-[#6B7280]">
                  Trial Ends
                </p>
                <p className="mt-1 text-sm font-medium text-[#17181C]">
                  {subscription.trialEndDate
                    ? new Date(subscription.trialEndDate).toLocaleDateString()
                    : 'No active trial'}
                </p>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={CreditCard}
              title="No active subscription assigned"
              description="This organization does not have an assigned subscription plan yet. A platform administrator can assign a plan from the Platform Admin Console."
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Current Period Quota Usage</CardTitle>
          <CardDescription>
            {usage
              ? `Window: ${new Date(usage.periodStart).toLocaleDateString()} – ${new Date(usage.periodEnd).toLocaleDateString()}`
              : 'Metered usage across workspace capabilities.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {(usage?.metrics ?? []).map((metric) => {
              const limit = metric.isUnlimited ? null : metric.limitValue;
              const pct =
                limit && limit > 0
                  ? Math.min(100, Math.round((metric.quantity / limit) * 100))
                  : 0;
              return (
                <div key={metric.metricType} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#17181C]">
                      {metricLabels[metric.metricType] ?? metric.metricType}
                    </span>
                    <span className="text-[#6B7280]">
                      {metric.quantity}{' '}
                      {metric.isUnlimited
                        ? '/ Unlimited'
                        : limit !== null
                          ? `/ ${limit}`
                          : '(no limit configured)'}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#ECEEF1]">
                    <div
                      className="h-full rounded-full bg-[#5E6AD2] transition-all"
                      style={{
                        width: metric.isUnlimited
                          ? '15%'
                          : limit !== null
                            ? `${pct}%`
                            : '0%',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Available SaaS Plans</CardTitle>
          <CardDescription>
            Active plans configured in the platform database.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {plans.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="No active plans published"
              description="No commercial plans have been created yet in Platform Administration."
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              {plans.map((plan) => {
                const isCurrent = subscription?.planId === plan.id;
                return (
                  <div
                    key={plan.id}
                    className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-4"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-[#17181C]">
                          {plan.name}
                        </h4>
                        <Badge tone={isCurrent ? 'success' : 'neutral'}>
                          {isCurrent ? 'Current' : plan.interval}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-[#6B7280]">
                        {plan.description || `Code: ${plan.code}`}
                      </p>
                      <p className="mt-2 text-[11px] font-medium text-[#4B5563]">
                        Trial: {plan.trialDays} day
                        {plan.trialDays === 1 ? '' : 's'}
                      </p>

                      <ul className="mt-3 space-y-1.5 border-t border-[#E5E7EB] pt-3 text-xs text-[#374151]">
                        {plan.limits.length === 0 ? (
                          <li className="text-[#6B7280]">
                            No explicit limits configured
                          </li>
                        ) : (
                          plan.limits.map((lim) => (
                            <li
                              key={lim.id}
                              className="flex items-center justify-between"
                            >
                              <span>
                                {metricLabels[lim.metricType] ?? lim.metricType}
                              </span>
                              <span className="font-semibold">
                                {lim.isUnlimited
                                  ? 'Unlimited'
                                  : lim.limitValue ?? 0}
                              </span>
                            </li>
                          ))
                        )}
                      </ul>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
