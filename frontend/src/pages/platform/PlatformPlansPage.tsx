import { useState, type FormEvent } from 'react';
import { Layers, Plus } from 'lucide-react';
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
import {
  PlanInterval,
  PlatformRole,
  UsageMetricType,
} from '../../types/api';

interface LimitDraft {
  metricType: UsageMetricType;
  limitValue: string;
  isUnlimited: boolean;
}

const defaultLimitDrafts = (): LimitDraft[] =>
  Object.values(UsageMetricType).map((metricType) => ({
    metricType,
    limitValue: '10',
    isUnlimited: false,
  }));

export function PlatformPlansPage() {
  const { admin } = usePlatformAuth();
  const canCreate =
    admin?.role === PlatformRole.SUPER_ADMIN ||
    admin?.role === PlatformRole.PLATFORM_ADMIN;

  const { data, loading, error, reload } = useAsyncQuery(
    () => platformApiService.listPlans(),
    [],
  );
  const plans = data ?? [];

  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [interval, setInterval] = useState<PlanInterval>(PlanInterval.MONTHLY);
  const [trialDays, setTrialDays] = useState('14');
  const [limits, setLimits] = useState<LimitDraft[]>(defaultLimitDrafts);
  const [creating, setCreating] = useState(false);

  const handleCreatePlan = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setActionError(null);
    setSuccess(null);
    try {
      await platformApiService.createPlan({
        code: code.trim().toLowerCase(),
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        interval,
        trialDays: Number(trialDays) || 0,
        limits: limits.map((l) => ({
          metricType: l.metricType,
          isUnlimited: l.isUnlimited,
          limitValue: l.isUnlimited
            ? null
            : Math.max(0, Number(l.limitValue) || 0),
        })),
      });
      setCode('');
      setName('');
      setDescription('');
      setLimits(defaultLimitDrafts());
      setSuccess('Subscription plan created.');
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
          SaaS Plans &amp; Quota Entitlements
        </h1>
        <p className="mt-0.5 text-xs text-[#6B7280]">
          Create commercial plan tiers and configure normalized quota limits per
          usage metric.
        </p>
      </div>

      {(error || actionError) && (
        <Alert tone="error">{actionError ?? error}</Alert>
      )}
      {success && <Alert tone="success">{success}</Alert>}

      {canCreate && (
        <Card>
          <CardHeader>
            <CardTitle>Create Plan</CardTitle>
            <CardDescription>
              Define plan identifier, billing interval, trial length, and quota
              caps.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreatePlan} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-4">
                <Input
                  id="plan-code"
                  label="Plan code"
                  placeholder="growth-monthly"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                  pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
                />
                <Input
                  id="plan-name"
                  label="Plan name"
                  placeholder="Growth"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
                <Select
                  id="plan-interval"
                  label="Interval"
                  value={interval}
                  onChange={(e) =>
                    setInterval(e.target.value as PlanInterval)
                  }
                >
                  <option value="MONTHLY">MONTHLY</option>
                  <option value="YEARLY">YEARLY</option>
                  <option value="CUSTOM">CUSTOM</option>
                </Select>
                <Input
                  id="plan-trial-days"
                  type="number"
                  min={0}
                  label="Trial days"
                  value={trialDays}
                  onChange={(e) => setTrialDays(e.target.value)}
                />
              </div>

              <Input
                id="plan-description"
                label="Description (optional)"
                placeholder="Multi-location businesses with AI reply assistance"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />

              <div className="space-y-2 rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] p-3">
                <p className="text-xs font-semibold text-[#17181C]">
                  Metric Limits
                </p>
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {limits.map((lim, idx) => (
                    <div
                      key={lim.metricType}
                      className="rounded-lg border border-[#E5E7EB] bg-white p-3"
                    >
                      <p className="text-[11px] font-semibold text-[#374151]">
                        {lim.metricType}
                      </p>
                      <div className="mt-2 flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          disabled={lim.isUnlimited}
                          value={lim.limitValue}
                          onChange={(e) => {
                            const next = [...limits];
                            next[idx] = { ...lim, limitValue: e.target.value };
                            setLimits(next);
                          }}
                          aria-label={`Limit for ${lim.metricType}`}
                          className="h-8 w-24 rounded-md border border-[#D1D5DB] bg-white px-2 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15 disabled:bg-[#F7F8FA] disabled:text-[#6B7280]"
                        />
                        <label className="flex items-center gap-1.5 text-xs text-[#4B5563]">
                          <input
                            type="checkbox"
                            checked={lim.isUnlimited}
                            onChange={(e) => {
                              const next = [...limits];
                              next[idx] = {
                                ...lim,
                                isUnlimited: e.target.checked,
                              };
                              setLimits(next);
                            }}
                          />
                          Unlimited
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end">
                <Button type="submit" variant="secondary" isLoading={creating}>
                  <Plus className="h-4 w-4" />
                  Create Plan
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>All Plans</CardTitle>
          <CardDescription>
            Active and inactive plans registered on the platform.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading && plans.length === 0 ? (
            <LoadingState label="Loading plans..." />
          ) : plans.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="No plans defined yet"
              description="Create your first SaaS subscription plan above."
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {plans.map((plan) => (
                <div
                  key={plan.id}
                  className="rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-[#17181C]">
                      {plan.name}
                    </h4>
                    <Badge tone={plan.isActive ? 'success' : 'neutral'}>
                      {plan.isActive ? 'ACTIVE' : 'INACTIVE'}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-[#6B7280]">
                    {plan.code} · {plan.interval} · {plan.trialDays}d trial
                  </p>
                  <ul className="mt-3 space-y-1 border-t border-[#E5E7EB] pt-2.5 text-xs">
                    {plan.limits.map((lim) => (
                      <li
                        key={lim.id}
                        className="flex items-center justify-between text-[#374151]"
                      >
                        <span className="truncate pr-2">{lim.metricType}</span>
                        <span className="font-semibold">
                          {lim.isUnlimited ? '∞' : lim.limitValue ?? 0}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
