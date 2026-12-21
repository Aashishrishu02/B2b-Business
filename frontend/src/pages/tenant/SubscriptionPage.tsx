import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CreditCard,
  Download,
  Layers,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { billingApi } from '../../api/billing.api';
import { extractApiError } from '../../api/errors';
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
import { Modal } from '../../components/ui/Modal';
import { PageHeader } from '../../components/ui/PageHeader';
import { useAuth } from '../../contexts/auth-context';
import { PERMISSION_KEYS, hasTenantPermission } from '../../constants/permissions';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import type { Plan, PlanInterval, UsageMetricType } from '../../types/api';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (res: unknown) => void) => void;
    };
  }
}

const metricLabels: Record<UsageMetricType, string> = {
  CONNECTED_GOOGLE_ACCOUNTS: 'Connected Google Accounts',
  MANAGED_LOCATIONS: 'Managed Locations',
  LOCATIONS_PER_CLIENT: 'Locations per Client',
  AGENCY_CLIENTS: 'Agency Clients',
  REVIEWS_PROCESSED: 'Reviews Processed',
  AI_RESPONSES_GENERATED: 'AI Responses Generated',
  API_OPERATIONS: 'API Operations',
};

function formatCurrency(amountPaise: number, currency = 'INR'): string {
  const major = amountPaise / 100;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: major % 1 === 0 ? 0 : 2,
    }).format(major);
  } catch {
    return `${currency} ${major.toFixed(2)}`;
  }
}

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)), {
        once: true,
      });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function makeCheckoutIdempotencyKey(
  orgId: string | null,
  planId: string,
  purpose: string,
): string {
  return `${orgId}:${planId}:${purpose}:${Math.floor(Date.now() / 60_000)}`;
}

function subscriptionTone(
  status: string,
): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'ACTIVE':
      return 'success';
    case 'TRIALING':
      return 'info';
    case 'PAST_DUE':
      return 'warning';
    case 'EXPIRED':
    case 'CANCELED':
      return 'danger';
    default:
      return 'neutral';
  }
}

function paymentTone(
  status: string,
): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'CAPTURED':
      return 'success';
    case 'AUTHORIZED':
    case 'CREATED':
      return 'info';
    case 'ATTEMPTED':
    case 'REFUNDED':
      return 'warning';
    case 'FAILED':
    case 'EXPIRED':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function SubscriptionPage() {
  const { activeOrg, user } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;
  const permissions = activeOrg?.membership.effectivePermissions;
  const canViewInvoices = hasTenantPermission(
    permissions,
    PERMISSION_KEYS.BILLING_VIEW_INVOICES,
  );
  const canManage = hasTenantPermission(
    permissions,
    PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION,
  );

  const [intervalFilter, setIntervalFilter] = useState<'ALL' | PlanInterval>('ALL');
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelImmediate, setCancelImmediate] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [canceling, setCanceling] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'error' | 'info' | 'warning';
    title?: string;
    message: string;
  } | null>(null);

  const { data, loading, error, reload } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      const [subscription, usage, plans, billingStatus, payments, invoices] =
        await Promise.all([
          billingApi.getOrganizationSubscription(orgId),
          billingApi.getOrganizationUsage(orgId),
          billingApi.listPlans(),
          billingApi.getOrganizationBillingStatus(orgId),
          canViewInvoices
            ? billingApi.listPayments(orgId, { page: 1, limit: 25 })
            : Promise.resolve({ items: [], total: 0, page: 1, limit: 25 }),
          canViewInvoices
            ? billingApi.listInvoices(orgId, { page: 1, limit: 25 })
            : Promise.resolve({ items: [], total: 0, page: 1, limit: 25 }),
        ]);
      return { subscription, usage, plans, billingStatus, payments, invoices };
    },
    [orgId, canViewInvoices],
    { enabled: Boolean(orgId), cacheKey: 'tenant-subscription' },
  );

  if (loading && !data) {
    return <LoadingState label="Loading subscription, usage, and billing details..." />;
  }

  const subscription = data?.subscription ?? null;
  const usage = data?.usage ?? null;
  const plans = data?.plans ?? [];
  const billingStatus = data?.billingStatus ?? null;
  const payments = data?.payments.items ?? [];
  const invoices = data?.invoices.items ?? [];
  const gatewayConfigured = Boolean(billingStatus?.paymentGateway.configured);

  const filteredPlans = plans.filter((p) =>
    intervalFilter === 'ALL' ? true : p.interval === intervalFilter,
  );

  const openCheckoutForPlan = async (
    plan: Plan,
    purpose: 'INITIAL_PURCHASE' | 'RENEWAL' | 'PLAN_UPGRADE',
  ) => {
    const idempotencyKey = makeCheckoutIdempotencyKey(orgId, plan.id, purpose);
    const order = await billingApi.createCheckoutOrder({
      planId: plan.id,
      purpose,
      idempotencyKey,
    });

    const scriptLoaded = await loadRazorpayScript();
    if (!scriptLoaded || !window.Razorpay) {
      setFeedback({
        tone: 'warning',
        title: 'Checkout script unavailable',
        message: `Order ${order.razorpayOrderId} was created on the server. Razorpay Checkout JS could not load — you can retry or reconcile once payment completes.`,
      });
      await reload();
      return;
    }

    await new Promise<void>((resolve) => {
      const rzp = new window.Razorpay!({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'Meridian GBP',
        description: `${plan.name} (${plan.interval}) — Test Mode`,
        order_id: order.razorpayOrderId,
        prefill: {
          name: user?.name ?? '',
          email: user?.email ?? '',
        },
        theme: { color: '#2563eb' },
        modal: {
          ondismiss: () => {
            setFeedback({
              tone: 'info',
              title: 'Payment pending / cancelled',
              message: `Checkout closed before completion for order ${order.razorpayOrderId}. If money was debited, click Reconcile in Payment History.`,
            });
            resolve();
          },
        },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const verified = await billingApi.verifyPayment({
              razorpayOrderId: response.razorpay_order_id,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature,
            });
            if (verified.captured) {
              setFeedback({
                tone: 'success',
                title: 'Payment verified & subscription activated',
                message: `Invoice ${verified.invoiceNumber ?? ''} issued for ${formatCurrency(verified.amountPaise, verified.currency)}.`,
              });
            } else {
              setFeedback({
                tone: 'info',
                title: 'Payment authorized (pending capture)',
                message:
                  'Your payment is authorized and awaiting capture confirmation. Entitlements activate only after capture.',
              });
            }
          } catch (err) {
            setFeedback({
              tone: 'error',
              title: 'Payment verification failed',
              message: extractApiError(err).message,
            });
          } finally {
            await reload();
            resolve();
          }
        },
      });

      rzp.on('payment.failed', (failure: unknown) => {
        const desc =
          typeof failure === 'object' &&
          failure !== null &&
          'error' in failure &&
          typeof (failure as { error?: { description?: string } }).error
            ?.description === 'string'
            ? (failure as { error: { description: string } }).error.description
            : 'Payment failed at the payment gateway.';
        setFeedback({
          tone: 'error',
          title: 'Payment failed',
          message: desc,
        });
        void reload();
        resolve();
      });

      rzp.open();
    });
  };

  const handlePlanAction = async (plan: Plan) => {
    if (!orgId || !canManage) return;
    setBusyPlanId(plan.id);
    setFeedback(null);
    try {
      const result = await billingApi.changePlan(orgId, {
        planId: plan.id,
        mode: 'auto',
      });

      if (result.action === 'CHECKOUT_REQUIRED' && result.purpose) {
        if (!gatewayConfigured) {
          setFeedback({
            tone: 'info',
            title: 'Razorpay Test Mode not configured',
            message:
              billingStatus?.paymentGateway.message ||
              'Configure RAZORPAY_KEY_ID (rzp_test_*), RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET on the backend to enable Checkout.',
          });
          return;
        }
        await openCheckoutForPlan(plan, result.purpose);
      } else if (result.action === 'DOWNGRADE_SCHEDULED') {
        setFeedback({
          tone: 'success',
          title: 'Downgrade scheduled',
          message: `Switching to ${plan.name} at ${result.effectiveAt ? new Date(result.effectiveAt).toLocaleDateString() : 'period end'}. Current plan entitlements remain active until then.`,
        });
        await reload();
      } else if (result.action === 'ACTIVATED_FREE') {
        setFeedback({
          tone: 'success',
          title: 'Plan activated',
          message: `${plan.name} is now active.`,
        });
        await reload();
      } else {
        setFeedback({
          tone: 'info',
          message: result.message || 'No plan change needed.',
        });
      }
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: extractApiError(err).message,
      });
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleReconcile = async (transactionId: string) => {
    if (!orgId) return;
    setReconcilingId(transactionId);
    setFeedback(null);
    try {
      const res = await billingApi.reconcilePayment(orgId, { transactionId });
      setFeedback({
        tone: res.status === 'CAPTURED' ? 'success' : 'info',
        title: `Reconciliation: ${res.status}`,
        message:
          res.invoiceNumber
            ? `Payment captured and invoice ${res.invoiceNumber} issued.`
            : res.message || 'Transaction status refreshed from Razorpay.',
      });
      await reload();
    } catch (err) {
      setFeedback({ tone: 'error', message: extractApiError(err).message });
    } finally {
      setReconcilingId(null);
    }
  };

  const handleCancel = async () => {
    if (!orgId) return;
    setCanceling(true);
    setFeedback(null);
    try {
      await billingApi.cancelSubscription(orgId, {
        immediate: cancelImmediate,
        ...(cancelReason.trim() ? { reason: cancelReason.trim() } : {}),
      });
      setCancelOpen(false);
      setCancelReason('');
      setCancelImmediate(false);
      setFeedback({
        tone: 'success',
        message: cancelImmediate
          ? 'Subscription canceled immediately.'
          : 'Subscription scheduled to cancel at the end of the current billing period.',
      });
      await reload();
    } catch (err) {
      setFeedback({ tone: 'error', message: extractApiError(err).message });
    } finally {
      setCanceling(false);
    }
  };

  const handleResume = async () => {
    if (!orgId) return;
    setResuming(true);
    setFeedback(null);
    try {
      await billingApi.resumeSubscription(orgId);
      setFeedback({
        tone: 'success',
        message: 'Scheduled cancellation cleared. Your subscription remains active.',
      });
      await reload();
    } catch (err) {
      setFeedback({ tone: 'error', message: extractApiError(err).message });
    } finally {
      setResuming(false);
    }
  };

  const handleDownloadInvoice = async (invoiceId: string, invoiceNumber: string) => {
    if (!orgId) return;
    setDownloadingId(invoiceId);
    try {
      await billingApi.downloadInvoicePdf(orgId, invoiceId, invoiceNumber);
    } catch (err) {
      setFeedback({ tone: 'error', message: extractApiError(err).message });
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={CreditCard}
        eyebrow="Billing"
        title="Subscription & Billing"
        description="Manage your plan, Razorpay Test Mode payments, usage quotas, and invoices."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void reload()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        }
      />

      {error && <Alert tone="error">{error}</Alert>}
      {feedback && (
        <Alert tone={feedback.tone} title={feedback.title}>
          {feedback.message}
        </Alert>
      )}

      {billingStatus && !gatewayConfigured && (
        <Alert tone="info" title="Razorpay Test Mode status">
          {billingStatus.paymentGateway.message} Paid upgrades and manual renewals
          activate automatically once Test Mode credentials are configured.
        </Alert>
      )}

      {billingStatus?.billingMode === 'MANUAL_ORDER' && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span>
            Billing uses <strong>manual Razorpay Orders (Test Mode)</strong> — no
            automatic card/UPI recurring auto-debit is charged. Past-due accounts
            include a {billingStatus.gracePeriodDays ?? 7}-day grace period before
            expiry.
          </span>
        </div>
      )}

      {/* Active Subscription Summary */}
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Current Subscription</CardTitle>
            <CardDescription>
              Assigned plan and lifecycle state for {activeOrg?.organization.name}.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {subscription && (
              <Badge tone={subscriptionTone(subscription.status)}>
                {subscription.status}
              </Badge>
            )}
            {subscription &&
              canManage &&
              subscription.status === 'ACTIVE' &&
              subscription.cancelAtPeriodEnd && (
                <Button
                  size="sm"
                  variant="secondary"
                  isLoading={resuming}
                  onClick={() => void handleResume()}
                >
                  Resume Subscription
                </Button>
              )}
            {subscription &&
              canManage &&
              (subscription.status === 'ACTIVE' ||
                subscription.status === 'TRIALING' ||
                subscription.status === 'PAST_DUE') &&
              !subscription.cancelAtPeriodEnd && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setCancelOpen(true)}
                >
                  Cancel Plan
                </Button>
              )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {subscription ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <p className="text-[11px] font-medium text-muted">Plan &amp; Price</p>
                  <p className="mt-1 text-sm font-semibold text-ink">
                    {subscription.plan.name}
                  </p>
                  <p className="text-xs text-muted">
                    {subscription.plan.amountPaise > 0
                      ? `${formatCurrency(subscription.plan.amountPaise, subscription.plan.currency)} / ${subscription.plan.interval.toLowerCase()}`
                      : 'Free tier'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-muted">
                    Current Period
                  </p>
                  <p className="mt-1 text-xs font-medium text-ink">
                    {new Date(subscription.currentPeriodStart).toLocaleDateString()} –{' '}
                    {new Date(subscription.currentPeriodEnd).toLocaleDateString()}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Renewals: {subscription.renewalCount ?? 0}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-muted">
                    Trial / Expiry
                  </p>
                  <p className="mt-1 text-xs font-medium text-ink">
                    {subscription.trialEndDate
                      ? `Trial ends ${new Date(subscription.trialEndDate).toLocaleDateString()}`
                      : `Renews/expires ${new Date(subscription.currentPeriodEnd).toLocaleDateString()}`}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-muted">
                    Grace Period
                  </p>
                  <p className="mt-1 text-xs font-medium text-ink">
                    {subscription.gracePeriodEndsAt
                      ? `Ends ${new Date(subscription.gracePeriodEndsAt).toLocaleDateString()}`
                      : 'Not in grace period'}
                  </p>
                </div>
              </div>

              {subscription.cancelAtPeriodEnd && (
                <Alert tone="warning" title="Cancellation scheduled">
                  Your subscription will end on{' '}
                  {new Date(subscription.currentPeriodEnd).toLocaleDateString()}.
                  {subscription.cancellationReason
                    ? ` Reason: ${subscription.cancellationReason}`
                    : ''}
                </Alert>
              )}

              {subscription.scheduledPlan && (
                <Alert tone="info" title="Downgrade scheduled">
                  Scheduled to move to <strong>{subscription.scheduledPlan.name}</strong>{' '}
                  on {new Date(subscription.currentPeriodEnd).toLocaleDateString()}.
                </Alert>
              )}

              {subscription.status === 'PAST_DUE' && (
                <Alert tone="warning" title="Payment required (past due)">
                  Renew your plan before your grace period ends to keep paid quotas
                  active.
                </Alert>
              )}
            </>
          ) : (
            <EmptyState
              icon={CreditCard}
              title="No active subscription assigned"
              description="Choose a plan below to get started. Paid plans activate immediately after verified Razorpay Test Mode checkout."
            />
          )}
        </CardContent>
      </Card>

      {/* Quota Usage */}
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
              const remaining =
                limit !== null ? Math.max(0, limit - metric.quantity) : null;
              const pct =
                limit && limit > 0
                  ? Math.min(100, Math.round((metric.quantity / limit) * 100))
                  : 0;
              return (
                <div key={metric.metricType} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-ink">
                      {metricLabels[metric.metricType] ?? metric.metricType}
                    </span>
                    <span className="text-muted">
                      {metric.quantity}{' '}
                      {metric.isUnlimited
                        ? '/ Unlimited'
                        : limit !== null
                          ? `/ ${limit} (${remaining} remaining)`
                          : '(no limit configured)'}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className={`h-full rounded-full transition-all ${
                        pct >= 90 ? 'bg-danger' : 'bg-primary'
                      }`}
                      style={{
                        width: metric.isUnlimited
                          ? '12%'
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

      {/* Available Plans & Comparison */}
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Available Plans</CardTitle>
            <CardDescription>
              Compare monthly and yearly tiers. Prices are enforced server-side.
            </CardDescription>
          </div>
          <div className="inline-flex rounded-lg border border-border bg-surface-subtle p-1">
            {(['ALL', 'MONTHLY', 'YEARLY'] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setIntervalFilter(opt)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  intervalFilter === opt
                    ? 'bg-surface text-ink shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {opt === 'ALL' ? 'All' : opt === 'MONTHLY' ? 'Monthly' : 'Yearly'}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {filteredPlans.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="No active plans for this billing cycle"
              description="Try switching between Monthly and Yearly or contact Platform Administration."
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {filteredPlans.map((plan) => {
                const isCurrent = subscription?.planId === plan.id;
                const isScheduled = subscription?.scheduledPlanId === plan.id;
                const currentAmount = subscription?.plan.amountPaise ?? 0;
                const actionLabel = isCurrent
                  ? plan.amountPaise > 0
                    ? 'Renew Plan'
                    : 'Current Plan'
                  : isScheduled
                    ? 'Downgrade Scheduled'
                    : plan.amountPaise === 0
                      ? 'Switch to Free'
                      : subscription && plan.amountPaise < currentAmount
                        ? 'Schedule Downgrade'
                        : subscription
                          ? 'Upgrade Plan'
                          : 'Choose Plan';

                const disableAction =
                  !canManage ||
                  isScheduled ||
                  (isCurrent && plan.amountPaise === 0);

                return (
                  <div
                    key={plan.id}
                    className={`flex flex-col justify-between rounded-xl border p-4 ${
                      isCurrent
                        ? 'border-primary bg-surface'
                        : 'border-border bg-surface-subtle'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-ink">
                          {plan.name}
                        </h4>
                        <Badge tone={isCurrent ? 'success' : 'neutral'}>
                          {isCurrent ? 'Current' : plan.interval}
                        </Badge>
                      </div>
                      <p className="mt-2 text-2xl font-bold text-ink">
                        {plan.amountPaise > 0
                          ? formatCurrency(plan.amountPaise, plan.currency)
                          : 'Free'}
                        <span className="ml-1 text-xs font-normal text-muted">
                          / {plan.interval.toLowerCase()}
                        </span>
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        {plan.description || `Code: ${plan.code}`}
                      </p>
                      <p className="mt-1.5 text-[11px] font-medium text-ink-secondary">
                        Trial: {plan.trialDays} day{plan.trialDays === 1 ? '' : 's'}
                      </p>

                      {plan.features && plan.features.length > 0 && (
                        <ul className="mt-3 space-y-1 text-xs text-ink-secondary">
                          {plan.features.map((feat) => (
                            <li key={feat} className="flex items-start gap-1.5">
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      )}

                      <ul className="mt-3 space-y-1.5 border-t border-border pt-3 text-xs text-ink-secondary">
                        {plan.limits.length === 0 ? (
                          <li className="text-muted">No explicit quota caps</li>
                        ) : (
                          plan.limits.map((lim) => (
                            <li
                              key={lim.id}
                              className="flex items-center justify-between"
                            >
                              <span>
                                {metricLabels[lim.metricType] ?? lim.metricType}
                              </span>
                              <span className="font-semibold text-ink">
                                {lim.isUnlimited
                                  ? 'Unlimited'
                                  : (lim.limitValue ?? 0)}
                              </span>
                            </li>
                          ))
                        )}
                      </ul>
                    </div>

                    <div className="mt-4 pt-2">
                      <Button
                        className="w-full"
                        variant={isCurrent ? 'secondary' : 'primary'}
                        disabled={disableAction}
                        isLoading={busyPlanId === plan.id}
                        onClick={() => void handlePlanAction(plan)}
                      >
                        {actionLabel}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Payment History & Invoices */}
      {canViewInvoices && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Payment History</CardTitle>
              <CardDescription>
                Orders, attempts, and reconciliation status.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {payments.length === 0 ? (
                <EmptyState
                  icon={CreditCard}
                  title="No payments recorded"
                  description="Completed and attempted Razorpay orders will appear here."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted">
                        <th className="py-2 pr-3 font-semibold">Date</th>
                        <th className="py-2 pr-3 font-semibold">Plan</th>
                        <th className="py-2 pr-3 font-semibold">Amount</th>
                        <th className="py-2 pr-3 font-semibold">Status</th>
                        <th className="py-2 text-right font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {payments.map((tx) => {
                        const canReconcile =
                          canManage &&
                          (tx.status === 'CREATED' ||
                            tx.status === 'ATTEMPTED' ||
                            tx.status === 'AUTHORIZED');
                        return (
                          <tr key={tx.id}>
                            <td className="py-2.5 pr-3 whitespace-nowrap text-ink-secondary">
                              {new Date(tx.createdAt).toLocaleDateString()}
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="font-medium text-ink">
                                {tx.plan?.name ?? tx.purpose}
                              </div>
                              <div className="text-[11px] text-muted">
                                {tx.razorpayOrderId}
                              </div>
                              {tx.failureReason && (
                                <div className="mt-0.5 flex items-center gap-1 text-[11px] text-danger">
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  <span>{tx.failureReason}</span>
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 whitespace-nowrap font-medium text-ink">
                              {formatCurrency(tx.amountPaise, tx.currency)}
                            </td>
                            <td className="py-2.5 pr-3">
                              <Badge tone={paymentTone(tx.status)}>
                                {tx.status}
                              </Badge>
                            </td>
                            <td className="py-2.5 text-right">
                              {canReconcile ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  isLoading={reconcilingId === tx.id}
                                  onClick={() => void handleReconcile(tx.id)}
                                >
                                  Reconcile
                                </Button>
                              ) : (
                                <span className="text-[11px] text-muted">
                                  {tx.invoice?.invoiceNumber ?? '—'}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Invoices</CardTitle>
              <CardDescription>
                Downloadable PDF receipts for verified payments.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {invoices.length === 0 ? (
                <EmptyState
                  icon={ReceiptText}
                  title="No invoices issued yet"
                  description="Invoices are automatically generated once payment capture is verified."
                />
              ) : (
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
                            <div className="font-medium text-ink">
                              {inv.invoiceNumber}
                            </div>
                            <div className="text-[11px] text-muted">
                              {new Date(inv.issuedAt).toLocaleDateString()} ·{' '}
                              {inv.plan?.name ?? inv.description}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap font-medium text-ink">
                            {formatCurrency(inv.amountPaise, inv.currency)}
                          </td>
                          <td className="py-2.5 pr-3">
                            <Badge
                              tone={
                                inv.status === 'PAID'
                                  ? 'success'
                                  : inv.status === 'REFUNDED'
                                    ? 'warning'
                                    : 'neutral'
                              }
                            >
                              {inv.status}
                            </Badge>
                          </td>
                          <td className="py-2.5 text-right">
                            <Button
                              size="sm"
                              variant="secondary"
                              isLoading={downloadingId === inv.id}
                              onClick={() =>
                                void handleDownloadInvoice(inv.id, inv.invoiceNumber)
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
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Cancel Subscription Modal */}
      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Cancel Subscription"
        description="Choose whether to retain access until the end of your current billing period or cancel immediately."
      >
        <div className="space-y-4">
          <div className="space-y-2 text-xs text-ink-secondary">
            <label className="flex items-start gap-2 rounded-lg border border-border bg-surface-subtle p-3 cursor-pointer">
              <input
                type="radio"
                name="cancel-mode"
                checked={!cancelImmediate}
                onChange={() => setCancelImmediate(false)}
                className="mt-0.5"
              />
              <span>
                <strong className="text-ink">Cancel at period end</strong> — keep
                access until{' '}
                {subscription
                  ? new Date(subscription.currentPeriodEnd).toLocaleDateString()
                  : 'period end'}
                .
              </span>
            </label>
            <label className="flex items-start gap-2 rounded-lg border border-border bg-surface-subtle p-3 cursor-pointer">
              <input
                type="radio"
                name="cancel-mode"
                checked={cancelImmediate}
                onChange={() => setCancelImmediate(true)}
                className="mt-0.5"
              />
              <span>
                <strong className="text-ink">Cancel immediately</strong> — paid
                quotas revert right away.
              </span>
            </label>
          </div>

          <div>
            <label
              htmlFor="cancel-reason"
              className="block text-xs font-medium text-ink"
            >
              Reason (optional)
            </label>
            <textarea
              id="cancel-reason"
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Tell us why you're canceling..."
              className="mt-1 w-full rounded-lg border border-border-input bg-surface px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>
              Keep Plan
            </Button>
            <Button
              variant="danger"
              isLoading={canceling}
              onClick={() => void handleCancel()}
            >
              Confirm Cancellation
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
