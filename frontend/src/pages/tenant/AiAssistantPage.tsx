import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BotMessageSquare,
  CheckCircle2,
  Clock,
  Layers,
  RefreshCw,
  RotateCw,
  Sparkles,
} from 'lucide-react';
import { billingApi } from '../../api/billing.api';
import { extractApiError } from '../../api/errors';
import { googleApi } from '../../api/google.api';
import { getReviewProcessingBadge } from '../../lib/review-processing-status';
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
import { Drawer } from '../../components/ui/Drawer';
import { EmptyState } from '../../components/ui/EmptyState';
import { Textarea } from '../../components/ui/Input';
import { LoadingState } from '../../components/ui/LoadingState';
import { PageHeader } from '../../components/ui/PageHeader';
import {
  PERMISSION_KEYS,
  hasTenantPermission,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import {
  AI_BATCH_POLL_INTERVAL_MS,
  AI_MAX_CONSECUTIVE_POLL_ERRORS,
  AI_MAX_POLL_ITERATIONS,
  AI_SINGLE_POLL_INTERVAL_MS,
  isAiJobActiveStatus,
  reconcileBatchPollStep,
  shouldApplyCompletedJobDraft,
  type BatchPendingJob,
} from '../../lib/ai-polling';
import { cn } from '../../lib/cn';
import {
  OrganizationRole,
  UsageMetricType,
  type AiJobStatusItem,
  type BrandTone,
  type BusinessReviewItem,
  type ReviewAiAnalysis,
} from '../../types/api';

type AiWorkspaceTab = 'NEEDS_DRAFT' | 'DRAFTS_READY' | 'ALL';

const toneOptions: Array<{ label: string; value: BrandTone }> = [
  { label: 'Professional', value: 'PROFESSIONAL' },
  { label: 'Warm & Friendly', value: 'WARM' },
  { label: 'Concise', value: 'CONCISE' },
  { label: 'Empathetic', value: 'EMPATHETIC' },
  { label: 'Apologetic', value: 'APOLOGETIC' },
];

function sentimentTone(
  sentiment?: string,
): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (sentiment) {
    case 'POSITIVE':
      return 'success';
    case 'NEUTRAL':
      return 'warning';
    case 'NEGATIVE':
      return 'danger';
    default:
      return 'neutral';
  }
}

function riskTone(
  risk?: string,
): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (risk) {
    case 'HIGH':
      return 'danger';
    case 'MEDIUM':
      return 'warning';
    case 'LOW':
      return 'success';
    default:
      return 'neutral';
  }
}

export function AiAssistantPage() {
  const { activeOrg, hasRole } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;
  const effectivePerms = activeOrg?.membership.effectivePermissions;
  const canDraftAi = effectivePerms
    ? hasTenantPermission(effectivePerms, PERMISSION_KEYS.AI_GENERATE)
    : hasRole([
        OrganizationRole.OWNER,
        OrganizationRole.ADMIN,
        OrganizationRole.MANAGER,
        OrganizationRole.BUSINESS_MANAGER,
        OrganizationRole.STAFF,
        OrganizationRole.BUSINESS_STAFF,
      ]);

  const [tab, setTab] = useState<AiWorkspaceTab>('NEEDS_DRAFT');
  const [locationId, setLocationId] = useState('');
  const [tone, setTone] = useState<BrandTone>('PROFESSIONAL');
  const [brandVoice, setBrandVoice] = useState('');

  const [selectedReview, setSelectedReview] =
    useState<BusinessReviewItem | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [selectedAnalysis, setSelectedAnalysis] =
    useState<ReviewAiAnalysis | null>(null);
  const [activeJob, setActiveJob] = useState<AiJobStatusItem | null>(null);
  const [draftsByReview, setDraftsByReview] = useState<Record<string, string>>({});
  const [dirtyByReview, setDirtyByReview] = useState<Record<string, boolean>>({});
  const dirtyMapRef = useRef<Record<string, boolean>>({});

  const draftText = selectedReview
    ? draftsByReview[selectedReview.id] ??
      selectedReview.aiDraft ??
      selectedReview.publishedReply ??
      ''
    : '';

  const setDraftFor = useCallback((reviewId: string, value: string, markDirty = true) => {
    setDraftsByReview((prev) => ({ ...prev, [reviewId]: value }));
    dirtyMapRef.current[reviewId] = markDirty;
    setDirtyByReview((prev) => ({ ...prev, [reviewId]: markDirty }));
  }, []);

  const [busyAction, setBusyAction] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [pendingBatchJobs, setPendingBatchJobs] = useState<BatchPendingJob[]>(
    [],
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionInfo, setActionInfo] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const selectedReviewIdRef = useRef<string | null>(null);
  const batchProgressRef = useRef<{
    completed: number;
    failed: number;
    failedMessages: string[];
  }>({ completed: 0, failed: 0, failedMessages: [] });

  const { data, loading, error, reload } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      const [aiStatus, usage, locations, reviewsRes] = await Promise.all([
        googleApi.getAiStatus(orgId),
        hasTenantPermission(effectivePerms, PERMISSION_KEYS.DASHBOARD_VIEW) ? billingApi.getOrganizationUsage(orgId) : Promise.resolve(null),
        hasTenantPermission(effectivePerms, PERMISSION_KEYS.LOCATIONS_VIEW) ? googleApi.listLocations(orgId) : Promise.resolve([]),
        hasTenantPermission(effectivePerms, PERMISSION_KEYS.REVIEWS_VIEW) ? googleApi.listReviews(orgId, {
          page: 1,
          limit: 100,
          ...(locationId ? { locationId } : {}),
        }) : Promise.resolve({ items: [] }),
      ]);
      return {
        aiStatus,
        usage,
        locations,
        reviews: reviewsRes.items,
      };
    },
    [orgId, locationId, effectivePerms],
    { enabled: Boolean(orgId), cacheKey: 'tenant-ai-assistant' },
  );

  const aiJobIsRunning = Boolean(activeJob && isAiJobActiveStatus(activeJob.status));

  useEffect(() => {
    if (!orgId || !selectedReview?.id || !aiJobIsRunning) {
      return;
    }

    const targetReviewId = selectedReview.id;
    let cancelled = false;
    let pollIterations = 0;
    let consecutiveErrors = 0;

    const stopPollingWith = (fn: () => void) => {
      cancelled = true;
      window.clearInterval(interval);
      fn();
    };

    const poll = async () => {
      pollIterations += 1;
      if (pollIterations > AI_MAX_POLL_ITERATIONS) {
        stopPollingWith(() => {
          setActiveJob(null);
          setActionInfo(
            'AI task is still running in the background. Click Refresh in a moment to view results.',
          );
        });
        return;
      }

      try {
        const res = await googleApi.getReviewAiAnalysis(orgId, targetReviewId);
        if (cancelled) return;
        consecutiveErrors = 0;

        if (res.aiAnalysis) {
          setSelectedAnalysis(res.aiAnalysis);
        }
        if (res.latestJob) {
          setActiveJob(res.latestJob);
          if (res.latestJob.status === 'COMPLETED') {
            setActionInfo(null);
            if (shouldApplyCompletedJobDraft(res.latestJob, res.aiDraft)) {
              setDraftFor(targetReviewId, res.aiDraft!, false);
            }
            setSelectedReview((prev) =>
              prev && prev.id === res.reviewId
                ? {
                    ...prev,
                    sentiment: res.sentiment,
                    ...(res.latestJob?.mode !== 'ANALYZE'
                      ? { aiDraft: res.aiDraft }
                      : {}),
                    aiAnalysis: res.aiAnalysis,
                  }
                : prev,
            );
            setActionSuccess(
              res.latestJob.mode === 'ANALYZE'
                ? 'Gemini review analysis completed.'
                : 'Gemini AI reply draft generated.',
            );
            await reload();
          } else if (res.latestJob.status === 'FAILED') {
            setActionInfo(null);
            setActionError(
              res.latestJob.errorMessage ?? 'Gemini AI task failed.',
            );
          }
        }
      } catch {
        if (cancelled) return;
        consecutiveErrors += 1;
        if (consecutiveErrors >= AI_MAX_CONSECUTIVE_POLL_ERRORS) {
          stopPollingWith(() => {
            setActiveJob(null);
            setActionInfo(null);
            setActionError(
              'Lost connection while checking AI job status. Click Refresh to try again.',
            );
          });
        }
      }
    };

    const interval = window.setInterval(() => {
      void poll();
    }, AI_SINGLE_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [orgId, selectedReview?.id, aiJobIsRunning, reload, setDraftFor]);

  useEffect(() => {
    if (!orgId || pendingBatchJobs.length === 0) {
      return;
    }

    let cancelled = false;
    let pollIterations = 0;
    let consecutiveErrors = 0;
    let inFlight = false;

    const pollBatch = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      pollIterations += 1;

      if (pollIterations > AI_MAX_POLL_ITERATIONS) {
        cancelled = true;
        window.clearInterval(interval);
        setPendingBatchJobs([]);
        setActionInfo(
          'Batch generation is still finishing in the background. Click Refresh shortly to load remaining drafts.',
        );
        inFlight = false;
        return;
      }

      try {
        const settled = await Promise.allSettled(
          pendingBatchJobs.map(async (job) => ({
            reviewId: job.reviewId,
            response: await googleApi.getReviewAiAnalysis(orgId, job.reviewId),
          })),
        );
        if (cancelled) return;

        const outcomes = settled.map((item, idx) =>
          item.status === 'fulfilled'
            ? {
                reviewId: item.value.reviewId,
                ok: true,
                response: item.value.response,
              }
            : {
                reviewId: pendingBatchJobs[idx].reviewId,
                ok: false,
                errorMessage: extractApiError(item.reason).message,
              },
        );

        const reconciled = reconcileBatchPollStep(pendingBatchJobs, outcomes);
        if (!reconciled.hadAnySuccess) {
          consecutiveErrors += 1;
          if (consecutiveErrors >= AI_MAX_CONSECUTIVE_POLL_ERRORS) {
            cancelled = true;
            window.clearInterval(interval);
            setPendingBatchJobs([]);
            setActionInfo(null);
            setActionError(
              'Unable to poll batch draft status due to repeated network errors. Click Refresh to check completed drafts.',
            );
          }
          return;
        }

        consecutiveErrors = 0;

        for (const done of reconciled.newlyCompleted) {
          batchProgressRef.current.completed += 1;
          if (
            selectedReviewIdRef.current === done.reviewId &&
            done.response.latestJob &&
            shouldApplyCompletedJobDraft(
              done.response.latestJob,
              done.response.aiDraft,
            )
          ) {
            setSelectedAnalysis(done.response.aiAnalysis);
            if (!dirtyMapRef.current[done.reviewId] && done.response.aiDraft) {
              setDraftFor(done.reviewId, done.response.aiDraft, false);
            }
            setSelectedReview((prev) =>
              prev && prev.id === done.reviewId
                ? {
                    ...prev,
                    sentiment: done.response.sentiment,
                    aiDraft: done.response.aiDraft,
                    aiAnalysis: done.response.aiAnalysis,
                  }
                : prev,
            );
          }
        }

        for (const failed of reconciled.newlyFailed) {
          batchProgressRef.current.failed += 1;
          batchProgressRef.current.failedMessages.push(failed.errorMessage);
        }

        if (reconciled.remainingPending.length === 0) {
          cancelled = true;
          window.clearInterval(interval);
          const summary = batchProgressRef.current;
          setPendingBatchJobs([]);
          setActionInfo(null);
          if (summary.completed > 0) {
            setActionSuccess(
              `Batch finished: ${summary.completed} AI draft(s) generated.${
                summary.failed > 0 ? ` ${summary.failed} job(s) failed.` : ''
              }`,
            );
          }
          if (summary.failed > 0) {
            setActionError(
              summary.failedMessages[0] ??
                `${summary.failed} batch AI draft job(s) failed.`,
            );
          }
          await reload();
        } else if (
          reconciled.remainingPending.length !== pendingBatchJobs.length
        ) {
          setActionInfo(
            `Generating batch AI drafts (${reconciled.remainingPending.length} remaining)...`,
          );
          setPendingBatchJobs(reconciled.remainingPending);
        }
      } finally {
        inFlight = false;
      }
    };

    const interval = window.setInterval(() => {
      void pollBatch();
    }, AI_BATCH_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [orgId, pendingBatchJobs, reload, setDraftFor]);

  const aiStatus = data?.aiStatus ?? null;
  const locations = data?.locations ?? [];
  const allReviews = useMemo(() => data?.reviews ?? [], [data?.reviews]);
  const aiMetric = data?.usage?.metrics.find(
    (m) => m.metricType === UsageMetricType.AI_RESPONSES_GENERATED,
  );

  const needsDraftReviews = useMemo(
    () => allReviews.filter((r) => !r.publishedReply && !r.aiDraft),
    [allReviews],
  );
  const draftsReadyReviews = useMemo(
    () => allReviews.filter((r) => !r.publishedReply && Boolean(r.aiDraft)),
    [allReviews],
  );

  const visibleReviews = useMemo(
    () =>
      tab === 'NEEDS_DRAFT'
        ? needsDraftReviews
        : tab === 'DRAFTS_READY'
          ? draftsReadyReviews
          : allReviews,
    [tab, needsDraftReviews, draftsReadyReviews, allReviews],
  );

  const handleSelectReview = useCallback(
    async (rev: BusinessReviewItem, openDrawerOnMobile = true) => {
      selectedReviewIdRef.current = rev.id;
      setSelectedReview(rev);
      setSelectedAnalysis(rev.aiAnalysis ?? null);
      if (openDrawerOnMobile && typeof window !== 'undefined' && window.innerWidth < 1024) {
        setMobileDrawerOpen(true);
      }
      setActiveJob(null);
      setActionError(null);
      setActionInfo(null);
      setActionSuccess(null);

      if (orgId) {
        try {
          const res = await googleApi.getReviewAiAnalysis(orgId, rev.id);
          if (selectedReviewIdRef.current !== rev.id) {
            return;
          }
          setSelectedAnalysis(res.aiAnalysis);
          setActiveJob(res.latestJob);
          if (!dirtyMapRef.current[rev.id] && res.aiDraft) {
            setDraftsByReview((prev) => ({
              ...prev,
              [rev.id]: prev[rev.id] ?? res.aiDraft!,
            }));
          }
        } catch {
          // Non-blocking
        }
      }
    },
    [orgId],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      // Leave shortcuts such as Cmd/Ctrl+K (command palette) alone.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (visibleReviews.length === 0) return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        const idx = selectedReview
          ? visibleReviews.findIndex((r) => r.id === selectedReview.id)
          : -1;
        const next = visibleReviews[Math.min(visibleReviews.length - 1, idx + 1)] ?? visibleReviews[0];
        if (next) void handleSelectReview(next, false);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        const idx = selectedReview
          ? visibleReviews.findIndex((r) => r.id === selectedReview.id)
          : 0;
        const prev = visibleReviews[Math.max(0, idx - 1)] ?? visibleReviews[0];
        if (prev) void handleSelectReview(prev, false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visibleReviews, selectedReview, handleSelectReview]);

  if (loading && !data) {
    return <LoadingState label="Loading AI Review Assistant..." />;
  }

  const handleReviewAiAction = async (
    mode: 'ANALYZE' | 'GENERATE_DRAFT' | 'REGENERATE_DRAFT',
  ) => {
    if (!orgId || !selectedReview) return;
    setBusyAction(true);
    setActionError(null);
    setActionInfo(null);
    setActionSuccess(null);
    try {
      const payload = {
        tone,
        ...(brandVoice.trim() ? { brandVoice: brandVoice.trim() } : {}),
      };
      const job =
        mode === 'ANALYZE'
          ? await googleApi.analyzeReview(orgId, selectedReview.id, payload)
          : mode === 'REGENERATE_DRAFT'
            ? await googleApi.regenerateReviewDraft(
                orgId,
                selectedReview.id,
                payload,
              )
            : await googleApi.generateReviewDraft(
                orgId,
                selectedReview.id,
                payload,
              );
      setActiveJob(job);
      setActionInfo(
        job.deduplicated
          ? 'An AI job for this review is already active.'
          : mode === 'ANALYZE'
            ? 'Gemini analysis queued...'
            : 'Gemini reply draft queued...',
      );
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyAction(false);
    }
  };

  const handleBatchGenerate = async () => {
    if (!orgId || !locationId) return;
    setBatchBusy(true);
    setActionError(null);
    setActionInfo(null);
    setActionSuccess(null);
    try {
      const res = await googleApi.generateLocationDrafts(orgId, locationId, {
        tone,
        ...(brandVoice.trim() ? { brandVoice: brandVoice.trim() } : {}),
        unansweredOnly: true,
        onlyWithoutDraft: true,
        limit: 10,
      });

      const activeBatch = res.jobs
        .filter((j) => isAiJobActiveStatus(j.status))
        .map((j) => ({ jobId: j.id, reviewId: j.reviewId }));

      batchProgressRef.current = {
        completed: 0,
        failed: 0,
        failedMessages: [],
      };

      if (res.queuedCount === 0 && res.deduplicatedCount === 0) {
        setActionInfo(
          res.skippedConflictCount && res.skippedConflictCount > 0
            ? `No eligible reviews queued (${res.skippedConflictCount} skipped because another AI task is already running).`
            : 'No unanswered reviews without drafts found for this location.',
        );
      } else if (activeBatch.length > 0) {
        setPendingBatchJobs(activeBatch);
        setActionInfo(
          `Queued ${res.queuedCount} Gemini draft job(s) (${res.deduplicatedCount} already active). Polling ${activeBatch.length} job(s)...`,
        );
      } else {
        setActionSuccess(
          `Processed ${res.queuedCount} Gemini draft job(s) (${res.deduplicatedCount} already active).`,
        );
        await reload();
      }
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBatchBusy(false);
    }
  };

  const inspectorBody = !selectedReview ? (
    <EmptyState
      icon={Sparkles}
      title="Select a review"
      description="Choose any review from the list to inspect sentiment, topics, risk, and generate an editable reply draft."
    />
  ) : (
    <div className="space-y-4 text-xs">
      <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-ink">
            {selectedReview.reviewerName ?? 'Google User'}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="neutral">{selectedReview.status}</Badge>
            <Badge tone="info">
              Draft v{selectedReview.draftVersion ?? 0}
            </Badge>
            {selectedReview.autoPublishEligible && (
              <Badge tone="primary">Auto-Pilot Eligible</Badge>
            )}
            <Badge tone="warning">{selectedReview.starRating}★</Badge>
          </div>
        </div>
        <p className="mt-1.5 whitespace-pre-wrap text-ink-secondary">
          {selectedReview.comment ?? '(Rating only, no comment)'}
        </p>
      </div>

      {selectedAnalysis && (
        <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={sentimentTone(selectedAnalysis.sentiment)}>
              {selectedAnalysis.sentiment}
            </Badge>
            <Badge tone="neutral">{selectedAnalysis.language}</Badge>
            <Badge tone={riskTone(selectedAnalysis.riskLevel)}>
              Risk: {selectedAnalysis.riskLevel}
            </Badge>
            <Badge tone="info">
              Urgency: {selectedAnalysis.urgency}
            </Badge>
          </div>
          <p className="text-[11px] text-ink-secondary">
            <strong className="text-ink">Intent:</strong>{' '}
            {selectedAnalysis.customerIntent}
          </p>
          {selectedAnalysis.topics.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {selectedAnalysis.topics.map((topic) => (
                <Badge key={topic} tone="neutral">
                  {topic}
                </Badge>
              ))}
            </div>
          )}
          {selectedAnalysis.escalationIndicators.length > 0 && (
            <div className="rounded-md border border-danger-border bg-danger-bg px-2.5 py-1.5 text-[11px] text-danger-ink">
              Escalation indicators:{' '}
              {selectedAnalysis.escalationIndicators.join(', ')}
            </div>
          )}
          {selectedAnalysis.safetyWarnings.length > 0 && (
            <div className="rounded-md border border-warning-border bg-warning-bg px-2.5 py-1.5 text-[11px] text-warning-ink">
              {selectedAnalysis.safetyWarnings.join(' · ')}
            </div>
          )}
        </div>
      )}

      {(busyAction || aiJobIsRunning || activeJob) && (
        <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-subtle p-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-ink">
              {activeJob ? `Gemini (${activeJob.mode})` : 'Queuing Gemini task…'}
            </span>
            <Badge
              tone={
                activeJob?.status === 'COMPLETED'
                  ? 'success'
                  : activeJob?.status === 'FAILED'
                    ? 'danger'
                    : 'info'
              }
            >
              {activeJob?.status ?? 'QUEUED'}
            </Badge>
          </div>
          {(busyAction || aiJobIsRunning) && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
              <div className="h-full w-2/3 motion-safe:animate-pulse rounded-full bg-primary" />
            </div>
          )}
          {activeJob?.errorMessage && (
            <p className="text-[11px] text-danger-ink">{activeJob.errorMessage}</p>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] text-muted">
          <span>{dirtyByReview[selectedReview.id] ? 'Unsaved draft preserved' : 'Draft editor'}</span>
          <span className="tabular-nums">{draftText.length} / 2000</span>
        </div>
        <Textarea
          id="ai-draft-editor"
          label="Editable AI reply draft"
          placeholder="Generate a Gemini draft or edit messaging here..."
          value={draftText}
          onChange={(e) => setDraftFor(selectedReview.id, e.target.value, true)}
          maxLength={2000}
        />
      </div>

      {canDraftAi && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={
              !aiStatus?.configured || busyAction || aiJobIsRunning
            }
            isLoading={busyAction && activeJob?.mode === 'ANALYZE'}
            onClick={() => void handleReviewAiAction('ANALYZE')}
          >
            Analyze Review
          </Button>
          {!selectedReview.aiDraft ? (
            <Button
              size="sm"
              disabled={
                !aiStatus?.configured || busyAction || aiJobIsRunning
              }
              isLoading={busyAction || aiJobIsRunning}
              onClick={() =>
                void handleReviewAiAction('GENERATE_DRAFT')
              }
            >
              <Sparkles className="h-3.5 w-3.5" />
              Generate Draft
            </Button>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              disabled={
                !aiStatus?.configured || busyAction || aiJobIsRunning
              }
              isLoading={busyAction || aiJobIsRunning}
              onClick={() =>
                void handleReviewAiAction('REGENERATE_DRAFT')
              }
            >
              <RotateCw className="h-3.5 w-3.5" />
              Regenerate Draft
            </Button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        icon={BotMessageSquare}
        eyebrow="Reputation · AI"
        title="AI Reply Assistant"
        description="Gemini review sentiment, risk & topic analysis, contextual language-matched draft generation, and editable preview."
        actions={
          <>
          <Badge tone={aiStatus?.configured ? 'success' : 'warning'}>
            {aiStatus?.configured
              ? `Gemini ready · ${aiStatus.model}`
              : 'Gemini API key missing'}
          </Badge>
          <Badge tone="info">
            AI responses this period: {aiMetric?.quantity ?? 0}
            {aiMetric?.limitValue !== null && aiMetric?.limitValue !== undefined
              ? ` / ${aiMetric.limitValue}`
              : ''}
          </Badge>
          <Button variant="secondary" size="sm" onClick={() => void reload()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          </>
        }
      />

      {aiStatus && !aiStatus.configured && (
        <Alert tone="warning" title="Gemini AI configuration required">
          Configure a valid <code>GEMINI_API_KEY</code> on the backend server to
          run review analysis and draft generation.
        </Alert>
      )}
      {(error || actionError) && (
        <Alert tone="error">{actionError ?? error}</Alert>
      )}
      {actionInfo && <Alert tone="info">{actionInfo}</Alert>}
      {actionSuccess && <Alert tone="success">{actionSuccess}</Alert>}

      {/* Controls Bar with Smooth Tone Pills */}
      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
            <select
              aria-label="Filter AI assistant by location"
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              className="h-9 rounded-lg border border-border-input bg-surface px-3 text-xs text-ink transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            >
              <option value="">All locations</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>

            <input
              id="assistant-brand-voice"
              type="text"
              aria-label="Brand voice guidance"
              placeholder="Brand voice guidance (optional)"
              value={brandVoice}
              onChange={(e) => setBrandVoice(e.target.value)}
              maxLength={400}
              className="h-9 rounded-lg border border-border-input bg-surface px-3 text-xs text-ink placeholder:text-muted-light transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />

            <Button
              size="sm"
              variant="secondary"
              disabled={
                !canDraftAi ||
                !locationId ||
                !aiStatus?.configured ||
                batchBusy ||
                pendingBatchJobs.length > 0
              }
              isLoading={batchBusy || pendingBatchJobs.length > 0}
              onClick={() => void handleBatchGenerate()}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {pendingBatchJobs.length > 0
                ? `Generating (${pendingBatchJobs.length})...`
                : 'Batch Generate Drafts'}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-t border-border-subtle pt-2.5">
            <span className="mr-1 text-[11px] font-medium text-muted">Tone:</span>
            {toneOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setTone(opt.value)}
                className={cn(
                  'ui-press rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                  tone === opt.value
                    ? 'border-primary-tint-border bg-primary-tint text-primary-ink'
                    : 'border-border bg-surface-subtle text-ink-secondary hover:text-ink',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Workflow Stage Tabs */}
      <div className="inline-flex flex-wrap rounded-lg border border-border bg-surface p-1">
        <button
          type="button"
          onClick={() => setTab('NEEDS_DRAFT')}
          className={cn(
            'ui-press inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
            tab === 'NEEDS_DRAFT'
              ? 'bg-primary text-white shadow-[var(--shadow-xs)]'
              : 'text-muted hover:text-ink',
          )}
        >
          <Clock className="h-3.5 w-3.5" />
          Needs Draft ({needsDraftReviews.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('DRAFTS_READY')}
          className={cn(
            'ui-press inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
            tab === 'DRAFTS_READY'
              ? 'bg-primary text-white shadow-[var(--shadow-xs)]'
              : 'text-muted hover:text-ink',
          )}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          Drafts Ready ({draftsReadyReviews.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('ALL')}
          className={cn(
            'ui-press inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
            tab === 'ALL'
              ? 'bg-primary text-white shadow-[var(--shadow-xs)]'
              : 'text-muted hover:text-ink',
          )}
        >
          <Layers className="h-3.5 w-3.5" />
          All Reviews ({allReviews.length})
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>
              {tab === 'NEEDS_DRAFT'
                ? 'Unanswered Reviews Awaiting Draft'
                : tab === 'DRAFTS_READY'
                  ? 'Reviews with Generated AI Drafts'
                  : 'All Synced Reviews'}
            </CardTitle>
            <CardDescription>
              Use ↑ / ↓ keys or select a review to analyze sentiment or generate a reply draft.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {visibleReviews.length === 0 ? (
              <EmptyState
                icon={BotMessageSquare}
                title={
                  allReviews.length === 0
                    ? 'No synced reviews yet'
                    : 'No reviews match this view'
                }
                description={
                  allReviews.length === 0
                    ? 'Once Google Business Profile locations and customer reviews are synced, you can analyze sentiment and generate AI reply drafts here.'
                    : 'Switch tabs or adjust the location filter to inspect other synced reviews.'
                }
              />
            ) : (
              <div className="divide-y divide-border-subtle">
                {visibleReviews.map((rev) => {
                  const isSelected = selectedReview?.id === rev.id;
                  return (
                    <button
                      key={rev.id}
                      type="button"
                      onClick={() => void handleSelectReview(rev, true)}
                      className={cn(
                        'w-full cursor-pointer rounded-lg p-3 text-left transition-colors',
                        isSelected
                          ? 'bg-primary-tint ring-1 ring-inset ring-primary-tint-border'
                          : 'hover:bg-surface-subtle',
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-ink">
                            {rev.reviewerName ?? 'Google User'}
                          </p>
                          <p className="text-[11px] text-muted">
                            {rev.location?.name ?? 'Location'}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="warning">{rev.starRating}★</Badge>
                          <Badge tone={sentimentTone(rev.sentiment)}>
                            {rev.sentiment}
                          </Badge>
                          {rev.aiAnalysis?.riskLevel && (
                            <Badge tone={riskTone(rev.aiAnalysis.riskLevel)}>
                              Risk: {rev.aiAnalysis.riskLevel}
                            </Badge>
                          )}
                          {dirtyByReview[rev.id] && (
                            <Badge tone="primary">Unsaved draft</Badge>
                          )}
                          {rev.aiDraft && !dirtyByReview[rev.id] && (
                            <Badge tone="info">AI draft ready</Badge>
                          )}
                          {(() => {
                            const proc = getReviewProcessingBadge(rev);
                            return <Badge tone={proc.tone}>{proc.label}</Badge>;
                          })()}
                        </div>
                      </div>
                      {rev.processingReason && !rev.publishedReply && (
                        <p className="mt-1 text-[11px] text-muted">
                          {rev.processingReason}
                        </p>
                      )}
                      {rev.comment && (
                        <p className="mt-1.5 line-clamp-2 text-xs text-ink-secondary">
                          {rev.comment}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="hidden lg:block lg:col-span-2 lg:sticky lg:top-4 lg:self-start">
          <CardHeader>
            <CardTitle>AI Analysis &amp; Editable Draft</CardTitle>
            <CardDescription>
              Run Gemini analysis, generate or regenerate drafts, and preview
              reply messaging.
            </CardDescription>
          </CardHeader>
          <CardContent>{inspectorBody}</CardContent>
        </Card>
      </div>

      <Drawer
        open={mobileDrawerOpen && Boolean(selectedReview)}
        onClose={() => setMobileDrawerOpen(false)}
        title={selectedReview?.reviewerName ?? 'AI Draft Studio'}
        description={selectedReview?.location?.name ?? 'Analyze and draft reply'}
      >
        {inspectorBody}
      </Drawer>
    </div>
  );
}
