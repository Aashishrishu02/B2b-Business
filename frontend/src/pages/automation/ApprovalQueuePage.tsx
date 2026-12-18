import { useDebouncedSearch } from '../../hooks/useDebouncedSearch';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CheckSquare,
  History,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  approvalQueueApi,
  type ApprovalQueueReviewDetail,
  type ApprovalQueueReviewItem,
  type AssignableReviewerOption,
} from '../../api/approval-queue.api';
import { extractApiError } from '../../api/errors';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { useBusinessLocations } from '../../hooks/useBusinessLocations';
import { confirmDiscardChanges, useUnsavedChanges } from '../../hooks/useUnsavedChanges';
import {
  replyPublishingApi,
  type ReplyPublishAttemptItem,
} from '../../api/reply-publishing.api';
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
import {
  PERMISSION_KEYS,
  hasPlatformPermission,
  hasTenantPermission,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { getReviewProcessingBadge } from '../../lib/review-processing-status';
import { ReviewStatus } from '../../types/api';

export function ApprovalQueuePage() {
  const platformAuth = usePlatformAuth();
  const tenantAuth = useAuth();
  const isPlatformMode = Boolean(platformAuth.admin);

  const canApprove = isPlatformMode
    ? hasPlatformPermission(platformAuth.admin, PERMISSION_KEYS.REVIEWS_APPROVE)
    : hasTenantPermission(
        tenantAuth.activeOrg?.membership.effectivePermissions,
        PERMISSION_KEYS.REVIEWS_APPROVE,
      );

  const canEditDraft = isPlatformMode
    ? hasPlatformPermission(platformAuth.admin, PERMISSION_KEYS.AI_EDIT_DRAFT)
    : hasTenantPermission(
        tenantAuth.activeOrg?.membership.effectivePermissions,
        PERMISSION_KEYS.AI_EDIT_DRAFT,
      );

  const canRegenerate = isPlatformMode
    ? hasPlatformPermission(platformAuth.admin, PERMISSION_KEYS.AI_GENERATE)
    : hasTenantPermission(
        tenantAuth.activeOrg?.membership.effectivePermissions,
        PERMISSION_KEYS.AI_GENERATE,
      );

  const canPublish = isPlatformMode
    ? hasPlatformPermission(platformAuth.admin, PERMISSION_KEYS.REVIEWS_PUBLISH)
    : hasTenantPermission(
        tenantAuth.activeOrg?.membership.effectivePermissions,
        PERMISSION_KEYS.REVIEWS_PUBLISH,
      );

  const businesses = useMemo(() => {
    if (isPlatformMode) {
      return platformAuth.businesses.map((b) => ({ id: b.id, name: b.name }));
    }
    return tenantAuth.organizations.map((o) => ({
      id: o.organization.id,
      name: o.organization.name,
    }));
  }, [isPlatformMode, platformAuth.businesses, tenantAuth.organizations]);

  const activeTenantOrgId = tenantAuth.activeOrg?.organization.id ?? '';
  const [orgFilter, setOrgFilter] = useState<string>(() =>
    isPlatformMode
      ? platformAuth.activeBusinessId ?? ''
      : activeTenantOrgId,
  );
  const effectiveOrgId = isPlatformMode ? orgFilter : activeTenantOrgId;

  const locations = useBusinessLocations(effectiveOrgId || businesses[0]?.id || '', !isPlatformMode).data ?? [];
  const [locationFilter, setLocationFilter] = useState(
    () => (isPlatformMode ? platformAuth.activeLocationId ?? '' : ''),
  );

  useEffect(() => {
    if (!isPlatformMode) return;
    const t = window.setTimeout(() => {
      setOrgFilter(platformAuth.activeBusinessId ?? '');
      setLocationFilter(platformAuth.activeLocationId ?? '');
    }, 0);
    return () => window.clearTimeout(t);
  }, [
    isPlatformMode,
    platformAuth.activeBusinessId,
    platformAuth.activeLocationId,
  ]);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [riskFilter, setRiskFilter] = useState<string>('');
  const [ratingFilter, setRatingFilter] = useState<string>('');
  const [sentimentFilter, setSentimentFilter] = useState<string>('');
  const [autoPilotOnly, setAutoPilotOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const appliedSearchQuery = useDebouncedSearch(searchQuery);
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ApprovalQueueReviewDetail | null>(null);
  const [reviewers, setReviewers] = useState<AssignableReviewerOption[]>([]);
  const [draftEditor, setDraftEditor] = useState('');
  const [approvalNotes, setApprovalNotes] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);

  const [selectedBulkIds, setSelectedBulkIds] = useState<Set<string>>(new Set());
  const [bulkConfirmChecked, setBulkConfirmChecked] = useState(false);

  const [detailLoading, setDetailLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [publishAttempts, setPublishAttempts] = useState<
    ReplyPublishAttemptItem[]
  >([]);
  const [publishConfirmChecked, setPublishConfirmChecked] = useState(false);

  const scope = {
    organizationId: effectiveOrgId || undefined,
    locationId: locationFilter || undefined,
  };
  const filters = {
    ...scope,
    status: (statusFilter as ReviewStatus) || undefined,
    riskLevel: (riskFilter as 'LOW' | 'MEDIUM' | 'HIGH') || undefined,
    starRating: ratingFilter ? Number(ratingFilter) : undefined,
    sentiment: sentimentFilter || undefined,
    autoPublishEligible: autoPilotOnly ? true : undefined,
    search: appliedSearchQuery || undefined,
    page,
    limit: 12,
  };
  const summaryQuery = useAsyncQuery(
    () => approvalQueueApi.getSummary(isPlatformMode, scope),
    [isPlatformMode, scope],
    { cacheKey: 'approval-queue-summary' },
  );
  const queue = useAsyncQuery(
    () => approvalQueueApi.listQueue(isPlatformMode, filters),
    [isPlatformMode, filters],
    { cacheKey: 'approval-queue' },
  );
  const status = useAsyncQuery(
    () => replyPublishingApi.getLiveStatus(isPlatformMode ? 'platform' : 'tenant'),
    [isPlatformMode, scope],
    { live: true },
  );
  const summary = summaryQuery.data;
  const liveStatus = status.data;
  const items = queue.data?.items ?? [];
  const totalPages = queue.data?.pagination.totalPages ?? 1;
  const totalCount = queue.data?.pagination.total ?? 0;
  const loading = queue.loading;
  const error = actionError ?? queue.error ?? summaryQuery.error ?? status.error;
  const loadQueue = async () => {
    setSelectedBulkIds(new Set());
    setBulkConfirmChecked(false);
    await Promise.all([queue.reload(), summaryQuery.reload(), status.reload()]);
  };

  // An approval selection belongs to the specific revisions the user reviewed.
  const detailScope = JSON.stringify(scope);
  const [previousScope, setPreviousScope] = useState(detailScope);
  if (previousScope !== detailScope) {
    setPreviousScope(detailScope);
    setSelectedId(null);
    setDetail(null);
    setDetailLoading(false);
    setPublishConfirmChecked(false);
  }
  const [selectionSource, setSelectionSource] = useState(queue.data);
  if (selectionSource !== queue.data) {
    setSelectionSource(queue.data);
    setSelectedBulkIds(new Set());
    setBulkConfirmChecked(false);
  }
  const detailSequence = useRef(0);
  const actionPendingRef = useRef(false);
  const draftDirty = Boolean(
    detail && draftEditor !== (detail.finalReply ?? detail.aiDraft ?? ''),
  );
  useUnsavedChanges(
    draftDirty,
    'You have unsaved edits in the approval draft. Discard and leave?',
  );
  const loadDetail = useCallback(
    async (reviewId: string, orgId?: string) => {
      const request = ++detailSequence.current;
      setDetailLoading(true);
      setShowRejectBox(false);
      setRejectReason('');
      setPublishConfirmChecked(false);
      try {
        const mode = isPlatformMode ? 'platform' : 'tenant';
        const [d, assignable, pubStatus] = await Promise.all([
          approvalQueueApi.getReviewDetail(isPlatformMode, reviewId, orgId),
          approvalQueueApi.listAssignableReviewers(isPlatformMode, reviewId, orgId),
          replyPublishingApi
            .getReviewPublishingStatus(mode, reviewId)
            .catch(() => null),
        ]);
        if (request !== detailSequence.current) return;
        setDetail(d);
        setReviewers(assignable);
        setPublishAttempts(pubStatus?.attempts ?? []);
        setDraftEditor(d.finalReply ?? d.aiDraft ?? '');
        setApprovalNotes(d.approvalNotes ?? '');
      } catch (err) {
        if (request === detailSequence.current) {
          setDetail(null);
          setError(extractApiError(err).message);
        }
      } finally {
        if (request === detailSequence.current) setDetailLoading(false);
      }
    },
    [isPlatformMode],
  );

  useEffect(() => () => { detailSequence.current++; }, [effectiveOrgId, locationFilter]);

  const handleSelectReview = (rev: ApprovalQueueReviewItem) => {
    if (
      rev.id !== selectedId &&
      !confirmDiscardChanges(
        draftDirty,
        'Discard unsaved edits to the current reply draft?',
      )
    ) {
      return;
    }
    setSelectedId(rev.id);
    setSuccessMsg(null);
    setError(null);
    void loadDetail(rev.id, rev.organizationId);
  };

  const handleApprove = async () => {
    if (!detail || !canApprove || actionPendingRef.current) return;
    actionPendingRef.current = true;
    setActionLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await approvalQueueApi.approve(
        isPlatformMode,
        detail.id,
        {
          expectedReviewRevision: detail.reviewRevision,
          expectedAutomationVersion: detail.automationVersion,
          expectedDraftVersion: detail.draftVersion,
          approvalNotes: approvalNotes.trim() || undefined,
        },
        detail.organizationId,
      );
      setDetail(updated);
      setSuccessMsg(
        'Reply approved (stored as APPROVED; publishing is deferred to Phase 4).',
      );
      await loadQueue();
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      actionPendingRef.current = false;
      setActionLoading(false);
    }
  };


  const handleEditAndApprove = async () => {
    if (!detail || !canApprove || !canEditDraft || actionPendingRef.current) return;
    actionPendingRef.current = true;
    setActionLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await approvalQueueApi.editAndApprove(
        isPlatformMode,
        detail.id,
        {
          replyText: draftEditor,
          expectedReviewRevision: detail.reviewRevision,
          expectedAutomationVersion: detail.automationVersion,
          expectedDraftVersion: detail.draftVersion,
          approvalNotes: approvalNotes.trim() || undefined,
        },
        detail.organizationId,
      );
      setDetail(updated);
      setDraftEditor(updated.finalReply ?? updated.aiDraft ?? '');
      setSuccessMsg('Edited reply saved and approved (awaiting Phase 4 publish).');
      await loadQueue();
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      actionPendingRef.current = false;
      setActionLoading(false);
    }
  };


  const handleReject = async () => {
    if (!detail || !canApprove || actionPendingRef.current) return;
    if (!rejectReason.trim()) {
      setError('A rejection reason is required.');
      return;
    }
    actionPendingRef.current = true;
    setActionLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await approvalQueueApi.reject(
        isPlatformMode,
        detail.id,
        {
          reason: rejectReason.trim(),
          expectedDraftVersion: detail.draftVersion,
          expectedReviewRevision: detail.reviewRevision,
          expectedAutomationVersion: detail.automationVersion,
        },
        detail.organizationId,
      );
      setDetail(updated);
      setShowRejectBox(false);
      setRejectReason('');
      setSuccessMsg('Reply draft rejected and logged.');
      await loadQueue();
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      actionPendingRef.current = false;
      setActionLoading(false);
    }
  };


  const handleRegenerate = async () => {
    if (!detail || !canRegenerate || actionPendingRef.current) return;
    actionPendingRef.current = true;
    setActionLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await approvalQueueApi.regenerate(
        isPlatformMode,
        detail.id,
        {
          expectedReviewRevision: detail.reviewRevision,
          expectedDraftVersion: detail.draftVersion,
          expectedAutomationVersion: detail.automationVersion,
        },
        detail.organizationId,
      );
      setDetail(updated);
      setDraftEditor(updated.finalReply ?? updated.aiDraft ?? '');
      setSuccessMsg('AI draft regenerated and queued for review.');
      await loadQueue();
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      actionPendingRef.current = false;
      setActionLoading(false);
    }
  };


  const handleAssignReviewer = async (value: string) => {
    if (!detail || !canApprove) return;
    setActionLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const payload = value
        ? (() => {
            const [kind, id] = value.split(':') as ['USER' | 'PLATFORM_ADMIN', string];
            return {
              assigneeKind: kind,
              assigneeId: id,
              expectedAutomationVersion: detail.automationVersion,
            };
          })()
        : {
            assigneeKind: null,
            assigneeId: null,
            expectedAutomationVersion: detail.automationVersion,
          };

      const updated = await approvalQueueApi.assignReviewer(
        isPlatformMode,
        detail.id,
        payload,
        detail.organizationId,
      );
      setDetail(updated);
      setSuccessMsg(value ? 'Reviewer assigned.' : 'Reviewer unassigned.');
      await loadQueue();
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setActionLoading(false);
    }
  };


  const isBulkEligible = (rev: ApprovalQueueReviewItem) =>
    rev.status === ReviewStatus.PENDING_APPROVAL &&
    rev.latestRiskLevel === 'LOW' &&
    Boolean((rev.finalReply ?? rev.aiDraft ?? '').trim());

  const toggleBulkItem = (rev: ApprovalQueueReviewItem) => {
    if (!isBulkEligible(rev)) return;
    setSelectedBulkIds((prev) => {
      const next = new Set(prev);
      if (next.has(rev.id)) next.delete(rev.id);
      else if (next.size < 25) next.add(rev.id);
      return next;
    });
  };

  const handleBulkApprove = async () => {
    if (!canApprove || !bulkConfirmChecked || selectedBulkIds.size === 0) return;
    setActionLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const bulkItems = items
        .filter((i) => selectedBulkIds.has(i.id))
        .map((i) => ({
          reviewId: i.id,
          expectedReviewRevision: i.reviewRevision,
          expectedDraftVersion: i.draftVersion,
          expectedAutomationVersion: i.automationVersion,
        }));
      const res = await approvalQueueApi.bulkApprove(
        isPlatformMode,
        {
          confirmed: true,
          items: bulkItems,
        },
        effectiveOrgId || undefined,
      );
      setSuccessMsg(
        `Bulk approval finished: ${res.approvedCount} approved, ${res.failedCount} failed.`,
      );
      await loadQueue();
      if (selectedId) {
        const current = items.find((x) => x.id === selectedId);
        if (current) void loadDetail(current.id, current.organizationId);
      }
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setActionLoading(false);
    }
  };


  const handleRequestPublish = async () => {
    if (!detail || !canPublish || !publishConfirmChecked ||
        !liveStatus?.effectiveEnabled || liveStatus.emergencyStopActive) return;
    setActionLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const mode = isPlatformMode ? 'platform' : 'tenant';
      await replyPublishingApi.requestPublish(mode, detail.id, {
        confirmed: true,
        expectedReviewRevision: detail.reviewRevision,
        expectedDraftVersion: detail.draftVersion,
        expectedAutomationVersion: detail.automationVersion,
      });
      setSuccessMsg('Reply queued for Google Business Profile publishing.');
      setPublishConfirmChecked(false);
      await Promise.all([
        loadQueue(),
        loadDetail(detail.id, detail.organizationId),
      ]);
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleAttemptAction = async (
    attemptId: string,
    action: 'retry' | 'cancel' | 'reconcile',
  ) => {
    if (!detail || !canPublish) return;
    setActionLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const mode = isPlatformMode ? 'platform' : 'tenant';
      if (action === 'retry') {
        await replyPublishingApi.retryAttempt(mode, attemptId);
        setSuccessMsg('Publishing attempt re-queued.');
      } else if (action === 'cancel') {
        await replyPublishingApi.cancelAttempt(mode, attemptId);
        setSuccessMsg('Publishing attempt cancelled.');
      } else {
        const res = await replyPublishingApi.reconcileAttempt(mode, attemptId);
        setSuccessMsg(`Reconciliation complete: ${res.status}`);
      }
      await Promise.all([
        loadQueue(),
        loadDetail(detail.id, detail.organizationId),
      ]);
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setActionLoading(false);
    }
  };

  const currentAssigneeValue = detail?.assignedReviewerAdmin
    ? `PLATFORM_ADMIN:${detail.assignedReviewerAdmin.id}`
    : detail?.assignedReviewerUser
      ? `USER:${detail.assignedReviewerUser.id}`
      : '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            Approval Queue
          </h1>
          <p className="mt-1 text-xs text-muted">
            Review, edit, approve, reject, assign, and publish AI-drafted
            customer replies to Google Business Profile.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={queue.refreshing || queue.loading}
          onClick={() => {
            setError(null);
            void loadQueue();
            if (detail) void loadDetail(detail.id, detail.organizationId);
          }}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Queue
        </Button>
      </div>

      {liveStatus?.emergencyStopActive && (
        <Alert tone="error" title="Global Emergency Stop Active">
          All reply publishing to Google Business Profile is currently halted:{' '}
          {liveStatus.emergencyStopReason || 'Emergency stop enabled by Super Admin.'}
        </Alert>
      )}

      {/* Summary Cards */}
      {summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {[
            { label: 'Pending Approval', value: summary.pendingApproval },
            { label: 'Escalated', value: summary.escalated },
            { label: 'Approved (Unpublished)', value: summary.approved },
            { label: 'Rejected', value: summary.rejected },
            { label: 'Auto-Pilot Eligible', value: summary.autoPilotEligible },
          ].map((stat) => (
            <Card key={stat.label}>
              <CardContent className="p-3.5">
                <p className="text-[11px] font-medium text-muted">
                  {stat.label}
                </p>
                <p className="mt-1 text-xl font-semibold text-ink">
                  {stat.value}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Filters */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-muted-light" />
            <input
              type="text"
              placeholder="Search reviewer, comment, or draft..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              className="h-9 w-full rounded-lg border border-border bg-surface pr-3 pl-8 text-xs text-ink focus:border-primary focus:outline-none"
            />
          </div>

          {isPlatformMode && (
            <select
              aria-label="Filter by business"
              value={orgFilter}
              onChange={(e) => {
                setOrgFilter(e.target.value);
                setLocationFilter('');
                setPage(1);
              }}
              className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-ink"
            >
              <option value="">All Authorized Businesses</option>
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Filter by location"
            value={locationFilter}
            onChange={(e) => {
              setLocationFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-ink"
          >
            <option value="">All Locations</option>
            {locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-ink"
          >
            <option value="">All Queue Statuses</option>
            <option value="PENDING_APPROVAL">Pending Approval</option>
            <option value="ESCALATED">Escalated</option>
            <option value="APPROVED">Approved (Unpublished)</option>
            <option value="REJECTED">Rejected</option>
            <option value="FAILED">Failed</option>
          </select>

          <select
            aria-label="Filter by risk level"
            value={riskFilter}
            onChange={(e) => {
              setRiskFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-ink"
          >
            <option value="">All Risk Levels</option>
            <option value="LOW">Low Risk</option>
            <option value="MEDIUM">Medium Risk</option>
            <option value="HIGH">High Risk</option>
          </select>

          <select
            aria-label="Filter by rating"
            value={ratingFilter}
            onChange={(e) => {
              setRatingFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-ink"
          >
            <option value="">All Ratings</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={String(n)}>
                {n} Stars
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by sentiment"
            value={sentimentFilter}
            onChange={(e) => {
              setSentimentFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-ink"
          >
            <option value="">All Sentiments</option>
            <option value="POSITIVE">Positive</option>
            <option value="NEUTRAL">Neutral</option>
            <option value="NEGATIVE">Negative</option>
          </select>

          <label className="flex items-center gap-2 rounded-lg border border-border bg-surface-subtle px-3 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={autoPilotOnly}
              onChange={(e) => {
                setAutoPilotOnly(e.target.checked);
                setPage(1);
              }}
              className="h-3.5 w-3.5 accent-primary"
            />
            Auto-Pilot eligible only
          </label>
        </CardContent>
      </Card>

      {error && <Alert tone="error">{error}</Alert>}
      {successMsg && <Alert tone="success">{successMsg}</Alert>}

      {/* Bulk Approval Bar */}
      {canApprove && selectedBulkIds.size > 0 && (
        <Card className="border-primary-tint-border bg-primary-tint/60">
          <CardContent className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={bulkConfirmChecked}
                onChange={(e) => setBulkConfirmChecked(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span>
                Confirm bulk approval for{' '}
                <strong>{selectedBulkIds.size}</strong> selected low-risk
                review(s) (does not publish to Google).
              </span>
            </label>
            <Button
              size="sm"
              isLoading={actionLoading}
              disabled={!bulkConfirmChecked}
              onClick={() => void handleBulkApprove()}
            >
              <Check className="h-3.5 w-3.5" />
              Bulk Approve ({selectedBulkIds.size})
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Split View: Queue List + Detail Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Queue ({totalCount})</CardTitle>
              <CardDescription>
                Page {page} of {totalPages}
              </CardDescription>
            </div>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="secondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Prev
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {loading ? (
              <LoadingState label="Loading approval queue..." />
            ) : items.length === 0 ? (
              <EmptyState
                icon={CheckSquare}
                title="No matching queue reviews"
                description="Adjust your filters or sync locations to populate pending AI drafts."
              />
            ) : (
              items.map((rev) => {
                const badge = getReviewProcessingBadge(rev);
                const selected = selectedId === rev.id;
                const bulkAllowed = isBulkEligible(rev);
                return (
                  <div
                    key={rev.id}
                    className={`rounded-lg border p-3 transition ${
                      selected
                        ? 'border-primary bg-primary-tint/50'
                        : 'border-border bg-surface hover:bg-surface-subtle'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {canApprove && (
                        <input
                          type="checkbox"
                          disabled={!bulkAllowed}
                          checked={selectedBulkIds.has(rev.id)}
                          onChange={() => toggleBulkItem(rev)}
                          title={
                            bulkAllowed
                              ? 'Select for bulk approval'
                              : 'Only LOW-risk PENDING_APPROVAL reviews with drafts can be bulk approved'
                          }
                          className="mt-1 h-3.5 w-3.5 accent-primary disabled:opacity-40"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => handleSelectReview(rev)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="truncate text-xs font-semibold text-ink">
                            {rev.reviewerName || 'Anonymous Customer'}
                          </span>
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {rev.organization?.name ?? ''} · {rev.location?.name ?? ''} ·{' '}
                          {rev.starRating}★
                          {rev.latestRiskLevel ? ` · Risk: ${rev.latestRiskLevel}` : ''}
                        </p>
                        {rev.comment && (
                          <p className="mt-1.5 line-clamp-2 text-xs text-ink-secondary">
                            {rev.comment}
                          </p>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Detail & Actions Panel */}
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Review Detail &amp; Approval</CardTitle>
            <CardDescription>
              Inspect customer feedback, edit the draft, assign a reviewer, or
              record approval/rejection.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {detailLoading ? (
              <LoadingState label="Loading review detail..." />
            ) : !detail ? (
              <EmptyState
                icon={CheckSquare}
                title="Select a review"
                description="Choose any review from the queue to inspect its AI draft, risk signals, and approval history."
              />
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <div>
                    <p className="text-sm font-semibold text-ink">
                      {detail.reviewerName || 'Anonymous Customer'} ({detail.starRating}★)
                    </p>
                    <p className="text-xs text-muted">
                      {detail.organization?.name} · {detail.location?.name} · rev{' '}
                      {detail.reviewRevision} · draft v{detail.draftVersion}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={getReviewProcessingBadge(detail).tone}>
                      {getReviewProcessingBadge(detail).label}
                    </Badge>
                    {detail.latestRiskLevel && (
                      <Badge
                        tone={
                          detail.latestRiskLevel === 'HIGH'
                            ? 'danger'
                            : detail.latestRiskLevel === 'MEDIUM'
                              ? 'warning'
                              : 'success'
                        }
                      >
                        Risk: {detail.latestRiskLevel}
                      </Badge>
                    )}
                    {detail.autoPublishEligible && (
                      <Badge tone="success">Auto-Pilot Eligible</Badge>
                    )}
                  </div>
                </div>

                {/* Original Review */}
                <div className="rounded-lg border border-border bg-surface-subtle p-3.5">
                  <p className="text-[11px] font-medium text-muted">
                    Customer Review
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-ink">
                    {detail.comment || '(No written comment; star rating only)'}
                  </p>
                  {detail.processingReason && (
                    <p className="mt-2 text-[11px] text-ink-secondary">
                      <ShieldAlert className="mr-1 inline h-3.5 w-3.5 text-muted" />
                      {detail.processingReason}
                    </p>
                  )}
                </div>

                {detail.status === ReviewStatus.APPROVED && (
                  <Alert tone="success">
                    Approved by{' '}
                    {detail.approvedByAdmin?.name ??
                      detail.approvedByUser?.name ??
                      'Reviewer'}{' '}
                    on{' '}
                    {detail.approvedAt
                      ? new Date(detail.approvedAt).toLocaleString()
                      : '—'}
                    .{' '}
                    {liveStatus?.effectiveEnabled
                      ? 'Ready for explicit publishing to Google Business Profile.'
                      : 'Live Google publishing gate is currently fail-closed (disabled).'}
                  </Alert>
                )}

                {canPublish && detail.status === ReviewStatus.APPROVED && (
                  <div className="space-y-2.5 rounded-lg border border-primary-tint-border bg-primary-tint/40 p-3">
                    <label className="flex items-start gap-2 text-xs text-ink">
                      <input
                        type="checkbox"
                        checked={publishConfirmChecked}
                        onChange={(e) =>
                          setPublishConfirmChecked(e.target.checked)
                        }
                        className="mt-0.5 rounded border-border-input"
                      />
                      <span>
                        Confirm publishing this approved reply to Google Business
                        Profile (revision v{detail.reviewRevision}, draft v
                        {detail.draftVersion}).
                      </span>
                    </label>
                    <Button
                      size="sm"
                      variant="primary"
                      isLoading={actionLoading}
                      disabled={
                        !publishConfirmChecked ||
                        liveStatus?.emergencyStopActive ||
                        !liveStatus?.effectiveEnabled
                      }
                      onClick={() => void handleRequestPublish()}
                    >
                      <Send className="h-3.5 w-3.5" />
                      Publish Reply to Google
                    </Button>
                  </div>
                )}

                {publishAttempts.length > 0 && (
                  <div className="space-y-2 rounded-lg border border-border bg-surface-subtle p-3">
                    <div className="flex items-center justify-between text-xs font-medium text-ink">
                      <span>Latest Publish Attempt</span>
                      <Badge
                        tone={
                          publishAttempts[0].status === 'PUBLISHED'
                            ? 'success'
                            : publishAttempts[0].status === 'FAILED' ||
                                publishAttempts[0].status === 'BLOCKED'
                              ? 'danger'
                              : 'info'
                        }
                      >
                        {publishAttempts[0].status} ({publishAttempts[0].attemptCount}/
                        {publishAttempts[0].maxAttempts})
                      </Badge>
                    </div>
                    {publishAttempts[0].lastErrorMessage && (
                      <p className="text-xs text-danger-ink">
                        {publishAttempts[0].lastErrorMessage}
                      </p>
                    )}
                    {canPublish && (
                      <div className="flex flex-wrap gap-2">
                        {(publishAttempts[0].status === 'FAILED' ||
                          publishAttempts[0].status === 'BLOCKED') && (
                          <Button
                            size="sm"
                            variant="primary"
                            isLoading={actionLoading}
                            onClick={() =>
                              void handleAttemptAction(
                                publishAttempts[0].id,
                                'retry',
                              )
                            }
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Retry Publish
                          </Button>
                        )}
                        {(publishAttempts[0].status ===
                          'RECONCILIATION_REQUIRED' ||
                          publishAttempts[0].status === 'FAILED') && (
                          <Button
                            size="sm"
                            variant="secondary"
                            isLoading={actionLoading}
                            onClick={() =>
                              void handleAttemptAction(
                                publishAttempts[0].id,
                                'reconcile',
                              )
                            }
                          >
                            Reconcile
                          </Button>
                        )}
                        {(publishAttempts[0].status === 'QUEUED' ||
                          publishAttempts[0].status === 'RETRYING' ||
                          publishAttempts[0].status === 'FAILED' ||
                          publishAttempts[0].status === 'BLOCKED') && (
                          <Button
                            size="sm"
                            variant="ghost"
                            isLoading={actionLoading}
                            onClick={() =>
                              void handleAttemptAction(
                                publishAttempts[0].id,
                                'cancel',
                              )
                            }
                          >
                            Cancel
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {detail.status === ReviewStatus.REJECTED && (
                  <Alert tone="error">
                    Rejected
                    {detail.rejectionReason ? `: ${detail.rejectionReason}` : ''}.
                    Regenerate a draft or edit &amp; approve to reopen.
                  </Alert>
                )}

                {/* Reviewer Assignment */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
                    <UserCheck className="h-3.5 w-3.5 text-muted" />
                    Assigned Reviewer
                  </span>
                  <select
                    aria-label="Assign reviewer"
                    disabled={!canApprove || actionLoading}
                    value={currentAssigneeValue}
                    onChange={(e) => void handleAssignReviewer(e.target.value)}
                    className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-ink disabled:opacity-60"
                  >
                    <option value="">Unassigned</option>
                    {reviewers.map((r) => (
                      <option key={`${r.kind}:${r.id}`} value={`${r.kind}:${r.id}`}>
                        {r.name} ({r.role})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Reply Editor */}
                <div className="space-y-2">
                  <label
                    htmlFor="queue-reply-editor"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    AI-Generated / Editable Reply
                  </label>
                  <textarea
                    id="queue-reply-editor"
                    rows={4}
                    maxLength={2000}
                    disabled={!canEditDraft || actionLoading}
                    value={draftEditor}
                    onChange={(e) => setDraftEditor(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface p-3 text-xs text-ink focus:border-primary focus:outline-none disabled:bg-surface-subtle"
                  />
                  <input
                    type="text"
                    maxLength={500}
                    disabled={!canApprove || actionLoading}
                    placeholder="Approval notes (optional)"
                    value={approvalNotes}
                    onChange={(e) => setApprovalNotes(e.target.value)}
                    className="h-8 w-full rounded-lg border border-border bg-surface px-3 text-xs text-ink focus:border-primary focus:outline-none disabled:bg-surface-subtle"
                  />
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  {canApprove &&
                    detail.status !== ReviewStatus.APPROVED &&
                    detail.status !== ReviewStatus.PUBLISHED && (
                      <Button
                        size="sm"
                        isLoading={actionLoading}
                        onClick={() => void handleApprove()}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve
                      </Button>
                    )}

                  {canApprove &&
                    canEditDraft &&
                    detail.status !== ReviewStatus.PUBLISHED && (
                      <Button
                        size="sm"
                        variant="secondary"
                        isLoading={actionLoading}
                        onClick={() => void handleEditAndApprove()}
                      >
                        Edit &amp; Approve
                      </Button>
                    )}

                  {canApprove && detail.status !== ReviewStatus.PUBLISHED && (
                    <Button
                      size="sm"
                      variant="danger"
                      isLoading={actionLoading}
                      onClick={() => setShowRejectBox((s) => !s)}
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject
                    </Button>
                  )}

                  {canRegenerate && detail.status !== ReviewStatus.PUBLISHED && (
                    <Button
                      size="sm"
                      variant="secondary"
                      isLoading={actionLoading}
                      onClick={() => void handleRegenerate()}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Regenerate
                    </Button>
                  )}
                </div>

                {showRejectBox && canApprove && (
                  <div className="space-y-2 rounded-lg border border-danger-border bg-danger-bg p-3">
                    <label
                      htmlFor="reject-reason-input"
                      className="block text-xs font-medium text-danger-ink"
                    >
                      Rejection Reason (Required)
                    </label>
                    <input
                      id="reject-reason-input"
                      type="text"
                      maxLength={500}
                      placeholder="Explain why this draft was rejected..."
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      className="h-8 w-full rounded-lg border border-danger-border bg-surface px-2.5 text-xs text-ink"
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setShowRejectBox(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        isLoading={actionLoading}
                        onClick={() => void handleReject()}
                      >
                        Confirm Reject
                      </Button>
                    </div>
                  </div>
                )}

                {/* Approval & Audit History */}
                <div className="space-y-2 border-t border-border pt-4">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <History className="h-3.5 w-3.5 text-muted" />
                    Approval &amp; Processing History
                  </h3>
                  {detail.audits.length === 0 ? (
                    <p className="text-xs text-muted">No audit entries yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {detail.audits.slice(0, 8).map((a) => (
                        <div
                          key={a.id}
                          className="rounded-lg border border-border bg-surface-subtle p-2.5 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-ink">
                              {a.action}
                              {a.toStatus ? ` → ${a.toStatus}` : ''}
                            </span>
                            <span className="text-muted">
                              {new Date(a.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <p className="mt-0.5 text-muted">
                            Actor:{' '}
                            {a.actorPlatformAdmin?.name ??
                              a.actor?.name ??
                              'Automation System'}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Live Publishing Gate Notice */}
      <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-subtle px-3.5 py-2.5 text-xs text-muted">
        <AlertTriangle className="h-4 w-4 shrink-0 text-warning-ink" />
        <span>
          {liveStatus?.effectiveEnabled
            ? 'Live Google Business Profile reply publishing is active. Approved replies require explicit confirmation or active Auto-Pilot consent.'
            : 'Live Google Business Profile reply publishing is currently fail-closed (disabled). Approved replies remain safely in APPROVED state.'}
        </span>
      </div>
    </div>
  );
}
