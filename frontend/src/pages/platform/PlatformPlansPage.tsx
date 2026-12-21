import { useState, type FormEvent } from 'react';
import { Edit2, Layers, Plus, Power } from 'lucide-react';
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
import { Modal } from '../../components/ui/Modal';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import {
  PlanInterval,
  PlatformRole,
  UsageMetricType,
  type Plan,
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

function formatInr(amountPaise: number, currency = 'INR'): string {
  if (!amountPaise) return 'Free';
  return `${currency} ${(amountPaise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: amountPaise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PlatformPlansPage() {
  const { admin } = usePlatformAuth();
  const canManage =
    admin?.role === PlatformRole.SUPER_ADMIN ||
    admin?.role === PlatformRole.PLATFORM_ADMIN ||
    admin?.role === PlatformRole.PLATFORM_MANAGER;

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
  const [priceInr, setPriceInr] = useState('0');
  const [interval, setInterval] = useState<PlanInterval>(PlanInterval.MONTHLY);
  const [trialDays, setTrialDays] = useState('14');
  const [featuresText, setFeaturesText] = useState('');
  const [allowedModulesText, setAllowedModulesText] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [limits, setLimits] = useState<LimitDraft[]>(defaultLimitDrafts);
  const [creating, setCreating] = useState(false);

  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editPriceInr, setEditPriceInr] = useState('0');
  const [editInterval, setEditInterval] = useState<PlanInterval>(PlanInterval.MONTHLY);
  const [editTrialDays, setEditTrialDays] = useState('0');
  const [editFeaturesText, setEditFeaturesText] = useState('');
  const [editModulesText, setEditModulesText] = useState('');
  const [editIsActive, setEditIsActive] = useState(true);
  const [editIsDefault, setEditIsDefault] = useState(false);
  const [editLimits, setEditLimits] = useState<LimitDraft[]>(defaultLimitDrafts);
  const [savingEdit, setSavingEdit] = useState(false);

  const parsePaise = (raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 0) return 0;
    return Math.round(val * 100);
  };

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
        amountPaise: parsePaise(priceInr),
        currency: 'INR',
        trialDays: Number(trialDays) || 0,
        features: featuresText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        allowedModules: allowedModulesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        isDefault,
        limits: limits.map((l) => ({
          metricType: l.metricType,
          isUnlimited: l.isUnlimited,
          limitValue: l.isUnlimited ? null : Math.max(0, Number(l.limitValue) || 0),
        })),
      });
      setCode('');
      setName('');
      setDescription('');
      setPriceInr('0');
      setFeaturesText('');
      setAllowedModulesText('');
      setIsDefault(false);
      setLimits(defaultLimitDrafts());
      setSuccess('Subscription plan created.');
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (plan: Plan) => {
    setEditingPlan(plan);
    setEditName(plan.name);
    setEditDescription(plan.description ?? '');
    setEditPriceInr(String(plan.amountPaise / 100));
    setEditInterval(plan.interval);
    setEditTrialDays(String(plan.trialDays));
    setEditFeaturesText((plan.features ?? []).join('\n'));
    setEditModulesText((plan.allowedModules ?? []).join(', '));
    setEditIsActive(plan.isActive);
    setEditIsDefault(plan.isDefault);
    setEditLimits(
      Object.values(UsageMetricType).map((metricType) => {
        const found = plan.limits.find((l) => l.metricType === metricType);
        return {
          metricType,
          limitValue: found?.limitValue != null ? String(found.limitValue) : '0',
          isUnlimited: Boolean(found?.isUnlimited),
        };
      }),
    );
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingPlan) return;
    setSavingEdit(true);
    setActionError(null);
    setSuccess(null);
    try {
      await platformApiService.updatePlan(editingPlan.id, {
        name: editName.trim(),
        description: editDescription.trim() || null,
        interval: editInterval,
        amountPaise: parsePaise(editPriceInr),
        currency: 'INR',
        trialDays: Number(editTrialDays) || 0,
        features: editFeaturesText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        allowedModules: editModulesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        isActive: editIsActive,
        isDefault: editIsDefault,
        limits: editLimits.map((l) => ({
          metricType: l.metricType,
          isUnlimited: l.isUnlimited,
          limitValue: l.isUnlimited ? null : Math.max(0, Number(l.limitValue) || 0),
        })),
      });
      setEditingPlan(null);
      setSuccess('Subscription plan updated.');
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleActive = async (plan: Plan) => {
    setActionError(null);
    setSuccess(null);
    try {
      await platformApiService.updatePlan(plan.id, { isActive: !plan.isActive });
      setSuccess(
        `Plan "${plan.name}" ${plan.isActive ? 'deactivated' : 'activated'}.`,
      );
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          SaaS Plans &amp; Pricing
        </h1>
        <p className="mt-0.5 text-xs text-muted">
          Create and edit commercial plans, INR pricing (server-authoritative),
          feature highlights, module permissions, and usage quotas.
        </p>
      </div>

      {(error || actionError) && (
        <Alert tone="error">{actionError ?? error}</Alert>
      )}
      {success && <Alert tone="success">{success}</Alert>}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>Create Plan</CardTitle>
            <CardDescription>
              Define plan identifier, INR price (₹0 for free tier), billing interval,
              trial length, features, and quota limits.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreatePlan} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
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
                <Input
                  id="plan-price"
                  type="number"
                  step="0.01"
                  min={0}
                  label="Price (INR ₹)"
                  value={priceInr}
                  onChange={(e) => setPriceInr(e.target.value)}
                />
                <Select
                  id="plan-interval"
                  label="Interval"
                  value={interval}
                  onChange={(e) => setInterval(e.target.value as PlanInterval)}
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

              <div className="grid gap-4 md:grid-cols-2">
                <Input
                  id="plan-description"
                  label="Description (optional)"
                  placeholder="Multi-location businesses with AI reply assistance"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
                <Input
                  id="plan-modules"
                  label="Allowed modules (comma-separated, blank = all)"
                  placeholder="reviews, posts, media, analytics"
                  value={allowedModulesText}
                  onChange={(e) => setAllowedModulesText(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="plan-features"
                  className="block text-xs font-medium text-ink"
                >
                  Features (one per line)
                </label>
                <textarea
                  id="plan-features"
                  rows={3}
                  value={featuresText}
                  onChange={(e) => setFeaturesText(e.target.value)}
                  placeholder={'AI review reply drafting\nScheduled GBP posts\nPDF performance reports'}
                  className="mt-1 w-full rounded-lg border border-border-input bg-surface px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-ink-secondary">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                />
                Set as default fallback plan for organizations without an active subscription
              </label>

              <div className="space-y-2 rounded-lg border border-border bg-surface-subtle p-3">
                <p className="text-xs font-semibold text-ink">Metric Limits</p>
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {limits.map((lim, idx) => (
                    <div
                      key={lim.metricType}
                      className="rounded-lg border border-border bg-surface p-3"
                    >
                      <p className="text-[11px] font-semibold text-ink-secondary">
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
                          className="h-8 w-24 rounded-md border border-border-input bg-surface px-2 text-xs text-ink transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:bg-canvas disabled:text-muted"
                        />
                        <label className="flex items-center gap-1.5 text-xs text-ink-secondary">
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
                <Button type="submit" variant="primary" isLoading={creating}>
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
                  className="flex flex-col justify-between rounded-xl border border-border bg-surface-subtle p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold text-ink">{plan.name}</h4>
                      <div className="flex items-center gap-1.5">
                        {plan.isDefault && <Badge tone="info">DEFAULT</Badge>}
                        <Badge tone={plan.isActive ? 'success' : 'neutral'}>
                          {plan.isActive ? 'ACTIVE' : 'INACTIVE'}
                        </Badge>
                      </div>
                    </div>
                    <p className="mt-1 text-lg font-bold text-ink">
                      {formatInr(plan.amountPaise, plan.currency)}
                      <span className="ml-1 text-xs font-normal text-muted">
                        / {plan.interval.toLowerCase()}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      {plan.code} · {plan.trialDays}d trial
                    </p>
                    {plan.features && plan.features.length > 0 && (
                      <ul className="mt-2 space-y-0.5 text-xs text-ink-secondary">
                        {plan.features.map((f) => (
                          <li key={f}>• {f}</li>
                        ))}
                      </ul>
                    )}
                    <ul className="mt-3 space-y-1 border-t border-border pt-2.5 text-xs">
                      {plan.limits.map((lim) => (
                        <li
                          key={lim.id}
                          className="flex items-center justify-between text-ink-secondary"
                        >
                          <span className="truncate pr-2">{lim.metricType}</span>
                          <span className="font-semibold text-ink">
                            {lim.isUnlimited ? '∞' : (lim.limitValue ?? 0)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {canManage && (
                    <div className="mt-4 flex items-center gap-2 border-t border-border pt-3">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => openEdit(plan)}
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleToggleActive(plan)}
                      >
                        <Power className="h-3.5 w-3.5" />
                        {plan.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Modal
        open={Boolean(editingPlan)}
        onClose={() => setEditingPlan(null)}
        title={`Edit Plan: ${editingPlan?.name ?? ''}`}
        description="Update pricing, features, module list, active state, and quotas."
        size="lg"
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <div className="grid gap-3 md:grid-cols-4">
            <Input
              id="edit-plan-name"
              label="Name"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              required
            />
            <Input
              id="edit-plan-price"
              type="number"
              step="0.01"
              min={0}
              label="Price (INR ₹)"
              value={editPriceInr}
              onChange={(e) => setEditPriceInr(e.target.value)}
            />
            <Select
              id="edit-plan-interval"
              label="Interval"
              value={editInterval}
              onChange={(e) => setEditInterval(e.target.value as PlanInterval)}
            >
              <option value="MONTHLY">MONTHLY</option>
              <option value="YEARLY">YEARLY</option>
              <option value="CUSTOM">CUSTOM</option>
            </Select>
            <Input
              id="edit-plan-trial"
              type="number"
              min={0}
              label="Trial days"
              value={editTrialDays}
              onChange={(e) => setEditTrialDays(e.target.value)}
            />
          </div>

          <Input
            id="edit-plan-desc"
            label="Description"
            value={editDescription}
            onChange={(e) => setEditDescription(e.target.value)}
          />
          <Input
            id="edit-plan-modules"
            label="Allowed modules (comma-separated)"
            value={editModulesText}
            onChange={(e) => setEditModulesText(e.target.value)}
          />
          <textarea
            rows={3}
            value={editFeaturesText}
            onChange={(e) => setEditFeaturesText(e.target.value)}
            aria-label="Plan features"
            placeholder="One feature per line"
            className="w-full rounded-lg border border-border-input bg-surface px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
          />

          <div className="flex flex-wrap gap-4 text-xs text-ink-secondary">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={editIsActive}
                onChange={(e) => setEditIsActive(e.target.checked)}
              />
              Active (available for checkout)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={editIsDefault}
                onChange={(e) => setEditIsDefault(e.target.checked)}
              />
              Default fallback plan
            </label>
          </div>

          <div className="grid gap-2 md:grid-cols-2">
            {editLimits.map((lim, idx) => (
              <div
                key={lim.metricType}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-subtle px-3 py-2"
              >
                <span className="truncate text-[11px] font-medium text-ink-secondary">
                  {lim.metricType}
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    disabled={lim.isUnlimited}
                    value={lim.limitValue}
                    onChange={(e) => {
                      const next = [...editLimits];
                      next[idx] = { ...lim, limitValue: e.target.value };
                      setEditLimits(next);
                    }}
                    aria-label={`Edit limit for ${lim.metricType}`}
                    className="h-7 w-20 rounded border border-border-input bg-surface px-2 text-xs text-ink disabled:text-muted"
                  />
                  <label className="flex items-center gap-1 text-[11px] text-muted">
                    <input
                      type="checkbox"
                      checked={lim.isUnlimited}
                      onChange={(e) => {
                        const next = [...editLimits];
                        next[idx] = { ...lim, isUnlimited: e.target.checked };
                        setEditLimits(next);
                      }}
                    />
                    ∞
                  </label>
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditingPlan(null)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={savingEdit}>
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
