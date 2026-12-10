import { useState, type FormEvent } from 'react';
import { ReceiptText, Save } from 'lucide-react';
import { extractApiError } from '../../api/errors';
import { platformApiService } from '../../api/platform.api';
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
import { Input, Select } from '../../components/ui/Input';
import { LoadingState } from '../../components/ui/LoadingState';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { PlatformRole, SubscriptionStatus } from '../../types/api';

export function PlatformSubscriptionsPage() {
  const { admin } = usePlatformAuth();
  const canAssign =
    admin?.role === PlatformRole.SUPER_ADMIN ||
    admin?.role === PlatformRole.PLATFORM_ADMIN;
  const isSuperAdmin = admin?.role === PlatformRole.SUPER_ADMIN;

  const { data, loading, error, reload } = useAsyncQuery(async () => {
    const [orgsRes, plans, configs] = await Promise.all([
      platformApiService.listOrganizations({ page: 1, limit: 100 }),
      platformApiService.listPlans(),
      canAssign ? platformApiService.listConfigs() : Promise.resolve([]),
    ]);
    return { orgs: orgsRes.items, plans, configs };
  }, [canAssign]);

  const orgs = data?.orgs ?? [];
  const plans = data?.plans ?? [];
  const configs = data?.configs ?? [];

  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [subStatus, setSubStatus] = useState<string>('');
  const [periodDays, setPeriodDays] = useState('30');
  const [assigning, setAssigning] = useState(false);

  const [cfgKey, setCfgKey] = useState('');
  const [cfgValue, setCfgValue] = useState('');
  const [cfgPublic, setCfgPublic] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);

  const effectiveOrgId = selectedOrgId || orgs[0]?.id || '';
  const activePlans = plans.filter((p) => p.isActive);
  const effectivePlanId = selectedPlanId || activePlans[0]?.id || '';

  const handleAssignSubscription = async (e: FormEvent) => {
    e.preventDefault();
    if (!effectiveOrgId || !effectivePlanId) return;
    setAssigning(true);
    setActionError(null);
    setSuccess(null);
    try {
      const sub = await platformApiService.assignSubscription(effectiveOrgId, {
        planId: effectivePlanId,
        ...(subStatus ? { status: subStatus as SubscriptionStatus } : {}),
        periodDays: Number(periodDays) || 30,
      });
      setSuccess(
        `Assigned plan "${sub.plan.name}" (${sub.status}) to organization.`,
      );
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setAssigning(false);
    }
  };

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    setSavingCfg(true);
    setActionError(null);
    setSuccess(null);
    try {
      await platformApiService.upsertConfig({
        key: cfgKey.trim(),
        value: cfgValue,
        isPublic: cfgPublic,
      });
      setCfgKey('');
      setCfgValue('');
      setSuccess('Platform configuration saved.');
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setSavingCfg(false);
    }
  };

  if (loading && !data) {
    return <LoadingState label="Loading subscription assignments..." />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
          Subscriptions &amp; Platform Settings
        </h1>
        <p className="mt-0.5 text-xs text-[#6B7280]">
          Assign plans to customer organizations and manage non-secret platform
          settings.
        </p>
      </div>

      {(error || actionError) && (
        <Alert tone="error">{actionError ?? error}</Alert>
      )}
      {success && <Alert tone="success">{success}</Alert>}

      <Card>
        <CardHeader>
          <CardTitle>Assign Subscription to Organization</CardTitle>
          <CardDescription>
            Cancels any previous active/trialing subscription on the target
            organization and starts the selected plan period.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {orgs.length === 0 || activePlans.length === 0 ? (
            <EmptyState
              icon={ReceiptText}
              title="Organizations and active plans required"
              description="Ensure at least one organization and one active plan exist before assigning a subscription."
            />
          ) : (
            <form
              onSubmit={handleAssignSubscription}
              className="grid items-end gap-4 md:grid-cols-4"
            >
              <Select
                id="assign-org"
                label="Customer organization"
                value={effectiveOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                disabled={!canAssign}
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.slug})
                  </option>
                ))}
              </Select>

              <Select
                id="assign-plan"
                label="Target plan"
                value={effectivePlanId}
                onChange={(e) => setSelectedPlanId(e.target.value)}
                disabled={!canAssign}
              >
                {activePlans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.interval})
                  </option>
                ))}
              </Select>

              <Select
                id="assign-status"
                label="Initial status (optional)"
                value={subStatus}
                onChange={(e) => setSubStatus(e.target.value)}
                disabled={!canAssign}
              >
                <option value="">Auto (Trial if trialDays &gt; 0)</option>
                <option value="ACTIVE">ACTIVE</option>
                <option value="TRIALING">TRIALING</option>
                <option value="PAUSED">PAUSED</option>
              </Select>

              <div className="flex items-end gap-2">
                <div className="w-24">
                  <Input
                    id="assign-period-days"
                    type="number"
                    min={1}
                    label="Days"
                    value={periodDays}
                    onChange={(e) => setPeriodDays(e.target.value)}
                    disabled={!canAssign}
                  />
                </div>
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={!canAssign}
                  isLoading={assigning}
                >
                  Assign
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {canAssign && (
        <Card>
          <CardHeader>
            <CardTitle>Platform Configuration (Non-Secret)</CardTitle>
            <CardDescription>
              Operational flags and non-sensitive settings. Backend rejects any
              secret or credential keys.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {isSuperAdmin && (
              <form
                onSubmit={handleSaveConfig}
                className="grid items-end gap-3 md:grid-cols-4"
              >
                <Input
                  id="cfg-key"
                  label="Config key"
                  placeholder="maintenance.mode"
                  value={cfgKey}
                  onChange={(e) => setCfgKey(e.target.value)}
                  required
                />
                <Input
                  id="cfg-value"
                  label="Value"
                  placeholder="false"
                  value={cfgValue}
                  onChange={(e) => setCfgValue(e.target.value)}
                  required
                />
                <label className="flex h-9 items-center gap-2 text-xs text-[#374151]">
                  <input
                    type="checkbox"
                    checked={cfgPublic}
                    onChange={(e) => setCfgPublic(e.target.checked)}
                  />
                  Public flag
                </label>
                <Button type="submit" variant="secondary" isLoading={savingCfg}>
                  <Save className="h-3.5 w-3.5" />
                  Upsert Config
                </Button>
              </form>
            )}

            {configs.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#ECEEF1] text-[11px] uppercase tracking-wider text-[#6B7280]">
                      <th className="py-2 pr-4 font-semibold">Key</th>
                      <th className="py-2 pr-4 font-semibold">Value</th>
                      <th className="py-2 font-semibold">Visibility</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEEF1]">
                    {configs.map((cfg) => (
                      <tr key={cfg.id}>
                        <td className="py-2 pr-4 font-medium text-[#17181C]">
                          {cfg.key}
                        </td>
                        <td className="py-2 pr-4 text-[#4B5563]">
                          {cfg.value}
                        </td>
                        <td className="py-2">
                          <Badge tone={cfg.isPublic ? 'info' : 'neutral'}>
                            {cfg.isPublic ? 'Public' : 'Internal'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
