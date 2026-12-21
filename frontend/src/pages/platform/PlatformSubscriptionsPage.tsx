import { useState, type FormEvent } from 'react';
import {
  Download,
  Play,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Save,
} from 'lucide-react';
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
  PlatformRole,
  SubscriptionStatus,
  type AdminSubscriptionItem,
} from '../../types/api';

function formatInr(paise: number, currency = 'INR') {
  return `${currency} ${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PlatformSubscriptionsPage() {
  const { admin } = usePlatformAuth();
  const canAssign =
    admin?.role === PlatformRole.SUPER_ADMIN ||
    admin?.role === PlatformRole.PLATFORM_ADMIN ||
    admin?.role === PlatformRole.PLATFORM_MANAGER;
  const isSuperAdmin = admin?.role === PlatformRole.SUPER_ADMIN;
  const canManageWebhooks =
    admin?.role === PlatformRole.SUPER_ADMIN ||
    admin?.role === PlatformRole.PLATFORM_ADMIN;

  const { data, loading, error, reload } = useAsyncQuery(async () => {
    const [
      orgsRes,
      plans,
      overview,
      subsRes,
      paymentsRes,
      invoicesRes,
      webhooksRes,
      configs,
    ] = await Promise.all([
      platformApiService.listOrganizations({ page: 1, limit: 100 }),
      platformApiService.listPlans(),
      platformApiService.getBillingOverview(),
      platformApiService.listBillingSubscriptions({ page: 1, limit: 50 }),
      platformApiService.listBillingPayments({ page: 1, limit: 50 }),
      platformApiService.listBillingInvoices({ page: 1, limit: 50 }),
      canManageWebhooks
        ? platformApiService.listBillingWebhooks({ page: 1, limit: 50 })
        : Promise.resolve({ items: [], total: 0, page: 1, limit: 50 }),
      canAssign ? platformApiService.listConfigs() : Promise.resolve([]),
    ]);
    return {
      orgs: orgsRes.items,
      plans,
      overview,
      subscriptions: subsRes.items,
      payments: paymentsRes.items,
      invoices: invoicesRes.items,
      webhooks: webhooksRes.items,
      configs,
    };
  }, [canAssign, canManageWebhooks]);

  const orgs = data?.orgs ?? [];
  const plans = data?.plans ?? [];
  const overview = data?.overview ?? null;
  const subscriptions = data?.subscriptions ?? [];
  const payments = data?.payments ?? [];
  const invoices = data?.invoices ?? [];
  const webhooks = data?.webhooks ?? [];
  const configs = data?.configs ?? [];

  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sweeping, setSweeping] = useState(false);

  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [subStatus, setSubStatus] = useState('');
  const [periodDays, setPeriodDays] = useState('30');
  const [assigning, setAssigning] = useState(false);

  const [editingSub, setEditingSub] = useState<AdminSubscriptionItem | null>(null);
  const [editStatus, setEditStatus] = useState<SubscriptionStatus>(SubscriptionStatus.ACTIVE);
  const [editPeriodEnd, setEditPeriodEnd] = useState('');
  const [editTrialEnd, setEditTrialEnd] = useState('');
  const [editGraceEnd, setEditGraceEnd] = useState('');
  const [savingSub, setSavingSub] = useState(false);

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

  const openEditSub = (sub: AdminSubscriptionItem) => {
    setEditingSub(sub);
    setEditStatus(sub.status);
    setEditPeriodEnd(sub.currentPeriodEnd.slice(0, 10));
    setEditTrialEnd(sub.trialEndDate ? sub.trialEndDate.slice(0, 10) : '');
    setEditGraceEnd(sub.gracePeriodEndsAt ? sub.gracePeriodEndsAt.slice(0, 10) : '');
  };

  const handleSaveSub = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingSub) return;
    setSavingSub(true);
    setActionError(null);
    setSuccess(null);
    try {
      await platformApiService.updateBillingSubscription(editingSub.id, {
        status: editStatus,
        ...(editPeriodEnd
          ? { currentPeriodEnd: new Date(`${editPeriodEnd}T23:59:59.000Z`).toISOString() }
          : {}),
        trialEndDate: editTrialEnd
          ? new Date(`${editTrialEnd}T23:59:59.000Z`).toISOString()
          : null,
        gracePeriodEndsAt: editGraceEnd
          ? new Date(`${editGraceEnd}T23:59:59.000Z`).toISOString()
          : null,
      });
      setEditingSub(null);
      setSuccess('Subscription updated.');
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setSavingSub(false);
    }
  };

  const handleRunLifecycle = async () => {
    setSweeping(true);
    setActionError(null);
    setSuccess(null);
    try {
      const res = await platformApiService.runBillingLifecycle();
      setSuccess(
        `Lifecycle sweep complete: ${res.trialsExpired} trials expired, ${res.movedToPastDue} moved to past due, ${res.gracePeriodsExpired} grace periods expired, ${res.canceledAtPeriodEnd} canceled, ${res.downgradedToFree} downgraded to free.`,
      );
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setSweeping(false);
    }
  };

  const handleReconcile = async (id: string) => {
    setBusyId(id);
    setActionError(null);
    setSuccess(null);
    try {
      const res = await platformApiService.reconcileBillingPayment(id);
      setSuccess(`Reconciled payment: ${res.status}${res.invoiceNumber ? ` (${res.invoiceNumber})` : ''}`);
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryWebhook = async (id: string) => {
    setBusyId(id);
    setActionError(null);
    setSuccess(null);
    try {
      const res = await platformApiService.retryBillingWebhook(id);
      setSuccess(`Webhook retried: ${res.status}`);
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyId(null);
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
    return <LoadingState label="Loading billing overview and subscriptions..." />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            Billing &amp; Subscriptions
          </h1>
          <p className="mt-0.5 text-xs text-muted">
            Monitor Razorpay Test Mode revenue, trials, grace periods, payments,
            invoices, and webhooks.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canManageWebhooks && (
            <Button
              size="sm"
              variant="secondary"
              isLoading={sweeping}
              onClick={() => void handleRunLifecycle()}
            >
              <Play className="h-3.5 w-3.5" />
              Run Expiry Sweep
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => void reload()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {(error || actionError) && (
        <Alert tone="error">{actionError ?? error}</Alert>
      )}
      {success && <Alert tone="success">{success}</Alert>}

      {/* KPI Overview */}
      {overview && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-4">
              <p className="text-[11px] font-medium text-muted">Captured Revenue</p>
              <p className="mt-1 text-xl font-bold text-ink">
                {formatInr(overview.payments.capturedRevenuePaise, overview.payments.currency)}
              </p>
              <p className="mt-0.5 text-[11px] text-muted">
                {overview.payments.capturedCount} captured payments ({overview.billingMode})
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-[11px] font-medium text-muted">Active / Trialing</p>
              <p className="mt-1 text-xl font-bold text-ink">
                {overview.subscriptions.active} / {overview.subscriptions.trialing}
              </p>
              <p className="mt-0.5 text-[11px] text-muted">
                {overview.subscriptions.pastDue} past due · {overview.subscriptions.expired} expired
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-[11px] font-medium text-muted">Failed / Attempted</p>
              <p className="mt-1 text-xl font-bold text-ink">
                {overview.payments.failedOrAttemptedCount}
              </p>
              <p className="mt-0.5 text-[11px] text-muted">
                Webhooks pending: {overview.webhooks.pendingCount} · failed: {overview.webhooks.failedCount}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-[11px] font-medium text-muted">Razorpay Gateway</p>
              <div className="mt-1.5">
                <Badge tone={overview.gateway.configured ? 'success' : 'warning'}>
                  {overview.gateway.configured ? 'TEST MODE READY' : 'NOT CONFIGURED'}
                </Badge>
              </div>
              <p className="mt-1 text-[11px] text-muted line-clamp-2">
                {overview.gateway.message}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Assign Subscription */}
      <Card>
        <CardHeader>
          <CardTitle>Assign Subscription to Organization</CardTitle>
          <CardDescription>
            Replaces any active/trialing/past-due subscription on the target
            organization and starts the selected plan period.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {orgs.length === 0 || activePlans.length === 0 ? (
            <EmptyState
              icon={ReceiptText}
              title="Organizations and active plans required"
              description="Ensure at least one organization and one active plan exist before assigning."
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
                    {p.name} ({formatInr(p.amountPaise, p.currency)} / {p.interval})
                  </option>
                ))}
              </Select>
              <Select
                id="assign-status"
                label="Initial status"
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
                  variant="primary"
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

      {/* Subscriptions Table */}
      <Card>
        <CardHeader>
          <CardTitle>Organization Subscriptions</CardTitle>
          <CardDescription>
            Manage trials, expiry dates, grace periods, and status overrides.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted">
                  <th className="py-2 pr-3 font-semibold">Organization</th>
                  <th className="py-2 pr-3 font-semibold">Plan</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Period End</th>
                  <th className="py-2 pr-3 font-semibold">Trial / Grace</th>
                  <th className="py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {subscriptions.map((sub) => (
                  <tr key={sub.id}>
                    <td className="py-2.5 pr-3 font-medium text-ink">
                      {sub.organization?.name ?? sub.organizationId}
                    </td>
                    <td className="py-2.5 pr-3 text-ink-secondary">
                      {sub.plan.name} ({sub.plan.interval})
                    </td>
                    <td className="py-2.5 pr-3">
                      <Badge
                        tone={
                          sub.status === 'ACTIVE'
                            ? 'success'
                            : sub.status === 'TRIALING'
                              ? 'info'
                              : sub.status === 'PAST_DUE'
                                ? 'warning'
                                : 'danger'
                        }
                      >
                        {sub.status}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3 text-ink-secondary">
                      {new Date(sub.currentPeriodEnd).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 pr-3 text-muted">
                      {sub.trialEndDate
                        ? `Trial: ${new Date(sub.trialEndDate).toLocaleDateString()}`
                        : sub.gracePeriodEndsAt
                          ? `Grace: ${new Date(sub.gracePeriodEndsAt).toLocaleDateString()}`
                          : '—'}
                    </td>
                    <td className="py-2.5 text-right">
                      {canAssign && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openEditSub(sub)}
                        >
                          Manage
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Payments & Invoices */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Payment Transactions</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted">
                    <th className="py-2 pr-3 font-semibold">Org / Order</th>
                    <th className="py-2 pr-3 font-semibold">Amount</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-ink">
                          {p.organization?.name ?? p.organizationId}
                        </div>
                        <div className="text-[11px] text-muted">{p.razorpayOrderId}</div>
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-ink">
                        {formatInr(p.amountPaise, p.currency)}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge
                          tone={
                            p.status === 'CAPTURED'
                              ? 'success'
                              : p.status === 'FAILED' || p.status === 'EXPIRED'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {p.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 text-right">
                        {canManageWebhooks && p.status !== 'CAPTURED' && p.status !== 'REFUNDED' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            isLoading={busyId === p.id}
                            onClick={() => void handleReconcile(p.id)}
                          >
                            Reconcile
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Invoices</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted">
                    <th className="py-2 pr-3 font-semibold">Invoice</th>
                    <th className="py-2 pr-3 font-semibold">Amount</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 text-right font-semibold">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-ink">{inv.invoiceNumber}</div>
                        <div className="text-[11px] text-muted">
                          {inv.organization?.name ?? inv.organizationId}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-ink">
                        {formatInr(inv.amountPaise, inv.currency)}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={inv.status === 'PAID' ? 'success' : 'warning'}>
                          {inv.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            void platformApiService.downloadBillingInvoicePdf(
                              inv.id,
                              inv.invoiceNumber,
                            )
                          }
                        >
                          <Download className="h-3.5 w-3.5" />
                          PDF
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Webhooks */}
      {canManageWebhooks && (
        <Card>
          <CardHeader>
            <CardTitle>Razorpay Webhook Events</CardTitle>
            <CardDescription>
              HMAC-verified events persisted for idempotency and replay retry.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted">
                    <th className="py-2 pr-3 font-semibold">Event</th>
                    <th className="py-2 pr-3 font-semibold">Order / Payment</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 pr-3 font-semibold">Attempts</th>
                    <th className="py-2 text-right font-semibold">Retry</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {webhooks.map((wh) => (
                    <tr key={wh.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-ink">{wh.eventType}</div>
                        <div className="text-[11px] text-muted">{wh.externalEventId}</div>
                        {wh.lastError && (
                          <div className="text-[11px] text-danger">{wh.lastError}</div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-[11px] text-muted">
                        <div>{wh.razorpayOrderId ?? '—'}</div>
                        <div>{wh.razorpayPaymentId ?? ''}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge
                          tone={
                            wh.status === 'PROCESSED'
                              ? 'success'
                              : wh.status === 'FAILED'
                                ? 'danger'
                                : 'neutral'
                          }
                        >
                          {wh.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-3 text-ink-secondary">
                        {wh.processingAttempts}
                      </td>
                      <td className="py-2.5 text-right">
                        {(wh.status === 'FAILED' || wh.status === 'RECEIVED') && (
                          <Button
                            size="sm"
                            variant="secondary"
                            isLoading={busyId === wh.id}
                            onClick={() => void handleRetryWebhook(wh.id)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Retry
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Platform Config (preserved) */}
      {canAssign && (
        <Card>
          <CardHeader>
            <CardTitle>Platform Configuration (Non-Secret)</CardTitle>
            <CardDescription>
              Operational flags and non-sensitive settings. Backend rejects secret keys.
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
                <label className="flex h-9 items-center gap-2 text-xs text-ink-secondary">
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
                    <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted">
                      <th className="py-2 pr-4 font-semibold">Key</th>
                      <th className="py-2 pr-4 font-semibold">Value</th>
                      <th className="py-2 font-semibold">Visibility</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {configs.map((cfg) => (
                      <tr key={cfg.id}>
                        <td className="py-2 pr-4 font-medium text-ink">{cfg.key}</td>
                        <td className="py-2 pr-4 text-ink-secondary">{cfg.value}</td>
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

      {/* Manage Subscription Modal */}
      <Modal
        open={Boolean(editingSub)}
        onClose={() => setEditingSub(null)}
        title={`Manage Subscription: ${editingSub?.organization?.name ?? ''}`}
        description="Adjust status, trial end, period expiry, or grace period."
      >
        <form onSubmit={handleSaveSub} className="space-y-4">
          <Select
            id="sub-edit-status"
            label="Status"
            value={editStatus}
            onChange={(e) => setEditStatus(e.target.value as SubscriptionStatus)}
          >
            {Object.values(SubscriptionStatus).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <Input
            id="sub-edit-period-end"
            type="date"
            label="Current period end"
            value={editPeriodEnd}
            onChange={(e) => setEditPeriodEnd(e.target.value)}
          />
          <Input
            id="sub-edit-trial-end"
            type="date"
            label="Trial end date (blank to clear)"
            value={editTrialEnd}
            onChange={(e) => setEditTrialEnd(e.target.value)}
          />
          <Input
            id="sub-edit-grace-end"
            type="date"
            label="Grace period end (blank to clear)"
            value={editGraceEnd}
            onChange={(e) => setEditGraceEnd(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditingSub(null)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={savingSub}>
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
