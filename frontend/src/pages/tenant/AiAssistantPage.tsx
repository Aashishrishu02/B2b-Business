import { useEffect, useRef, useState } from 'react';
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
import { EmptyState } from '../../components/ui/EmptyState';
import { Textarea } from '../../components/ui/Input';
import { LoadingState } from '../../components/ui/LoadingState';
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
  const [selectedAnalysis, setSelectedAnalysis] =
    useState<ReviewAiAnalysis | null>(null);
  const [activeJob, setActiveJob] = useState<AiJobStatusItem | null>(null);
  const [draftText, setDraftText] = useState('');

  const [busyAction, setBusyAction] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [pendingBatchJobs, setPendingBatchJobs] = useState<BatchPendingJob[]>(
    [],
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionInfo, setActionInfo] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const selectedReviewIdRef = useRef<string | null>(null);
  const draftDirtyRef = useRef(false);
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
              setDraftText(res.aiDraft!);
              draftDirtyRef.current = false;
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
  }, [orgId, selectedReview?.id, aiJobIsRunning, reload]);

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
            if (!draftDirtyRef.current && done.response.aiDraft) {
              setDraftText(done.response.aiDraft);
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
  }, [orgId, pendingBatchJobs, reload]);

  if (loading && !data) {
    return <LoadingState label="Loading AI Review Assistant..." />;
  }

  const aiStatus = data?.aiStatus ?? null;
  const locations = data?.locations ?? [];
  const allReviews = data?.reviews ?? [];
  const aiMetric = data?.usage?.metrics.find(
    (m) => m.metricType === UsageMetricType.AI_RESPONSES_GENERATED,
  );

  const needsDraftReviews = allReviews.filter(
    (r) => !r.publishedReply && !r.aiDraft,
  );
  const draftsReadyReviews = allReviews.filter(
    (r) => !r.publishedReply && Boolean(r.aiDraft),
  );

  const visibleReviews =
    tab === 'NEEDS_DRAFT'
      ? needsDraftReviews
      : tab === 'DRAFTS_READY'
        ? draftsReadyReviews
        : allReviews;

  const handleSelectReview = async (rev: BusinessReviewItem) => {
    selectedReviewIdRef.current = rev.id;
    draftDirtyRef.current = false;
    setSelectedReview(rev);
    setSelectedAnalysis(rev.aiAnalysis ?? null);
    setDraftText(rev.aiDraft ?? rev.publishedReply ?? '');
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
        if (!draftDirtyRef.current && res.aiDraft) {
          setDraftText(res.aiDraft);
        }
      } catch {
        // Non-blocking
      }
    }
  };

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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
            AI Reply Assistant
          </h1>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Gemini review sentiment, risk &amp; topic analysis, contextual
            language-matched draft generation, and editable preview.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
        </div>
      </div>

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

      {/* Controls Bar */}
      <Card>
        <CardContent className="grid gap-3 pt-4 md:grid-cols-4">
          <select
            aria-label="Filter AI assistant by location"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            className="h-9 rounded-lg border border-[#D1D5DB] bg-white px-3 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
          >
            <option value="">All locations</option>
            {locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Default AI reply tone"
            value={tone}
            onChange={(e) => setTone(e.target.value as BrandTone)}
            className="h-9 rounded-lg border border-[#D1D5DB] bg-white px-3 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
          >
            {toneOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                Tone: {opt.label}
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
            className="h-9 rounded-lg border border-[#D1D5DB] bg-white px-3 text-xs text-[#17181C] placeholder:text-[#9CA3AF] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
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
        </CardContent>
      </Card>

      {/* Workflow Stage Tabs */}
      <div className="inline-flex flex-wrap rounded-lg border border-[#E5E7EB] bg-white p-1">
        <button
          type="button"
          onClick={() => setTab('NEEDS_DRAFT')}
          className={cn(
            'inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            tab === 'NEEDS_DRAFT'
              ? 'bg-[#17181C] text-white'
              : 'text-[#6B7280] hover:text-[#17181C]',
          )}
        >
          <Clock className="h-3.5 w-3.5" />
          Needs Draft ({needsDraftReviews.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('DRAFTS_READY')}
          className={cn(
            'inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            tab === 'DRAFTS_READY'
              ? 'bg-[#17181C] text-white'
              : 'text-[#6B7280] hover:text-[#17181C]',
          )}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          Drafts Ready ({draftsReadyReviews.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('ALL')}
          className={cn(
            'inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            tab === 'ALL'
              ? 'bg-[#17181C] text-white'
              : 'text-[#6B7280] hover:text-[#17181C]',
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
              Select a synced customer review to analyze sentiment or generate a
              contextual reply draft.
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
              <div className="divide-y divide-[#ECEEF1]">
                {visibleReviews.map((rev) => {
                  const isSelected = selectedReview?.id === rev.id;
                  return (
                    <div
                      key={rev.id}
                      onClick={() => void handleSelectReview(rev)}
                      className={`cursor-pointer rounded-lg p-3 transition-colors ${
                        isSelected
                          ? 'bg-[#EEF0FF] ring-1 ring-inset ring-[#D4D8FA]'
                          : 'hover:bg-[#FAFBFC]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-[#17181C]">
                            {rev.reviewerName ?? 'Google User'}
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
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
                          {rev.aiDraft && (
                            <Badge tone="info">AI draft ready</Badge>
                          )}
                          {(() => {
                            const proc = getReviewProcessingBadge(rev);
                            return <Badge tone={proc.tone}>{proc.label}</Badge>;
                          })()}
                        </div>
                      </div>
                      {rev.processingReason && !rev.publishedReply && (
                        <p className="mt-1 text-[11px] text-[#6B7280]">
                          {rev.processingReason}
                        </p>
                      )}
                      {rev.comment && (
                        <p className="mt-1.5 line-clamp-2 text-xs text-[#4B5563]">
                          {rev.comment}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>AI Analysis &amp; Editable Draft</CardTitle>
            <CardDescription>
              Run Gemini analysis, generate or regenerate drafts, and preview
              reply messaging.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            {!selectedReview ? (
              <EmptyState
                icon={Sparkles}
                title="Select a review"
                description="Choose any review from the list to inspect sentiment, topics, risk, and generate an editable reply draft."
              />
            ) : (
              <>
                <div className="rounded-lg border border-[#ECEEF1] bg-[#FAFBFC] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#17181C]">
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
                  <p className="mt-1.5 whitespace-pre-wrap text-[#374151]">
                    {selectedReview.comment ?? '(Rating only, no comment)'}
                  </p>
                </div>

                {selectedAnalysis && (
                  <div className="space-y-2 rounded-lg border border-[#E5E7EB] bg-white p-3">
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
                    <p className="text-[11px] text-[#4B5563]">
                      <strong className="text-[#17181C]">Intent:</strong>{' '}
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
                      <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-[11px] text-[#991B1B]">
                        Escalation indicators:{' '}
                        {selectedAnalysis.escalationIndicators.join(', ')}
                      </div>
                    )}
                    {selectedAnalysis.safetyWarnings.length > 0 && (
                      <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1.5 text-[11px] text-[#92400E]">
                        {selectedAnalysis.safetyWarnings.join(' · ')}
                      </div>
                    )}
                  </div>
                )}

                {activeJob && (
                  <p className="text-[11px] text-[#6B7280]">
                    Job ({activeJob.mode}):{' '}
                    <strong className="text-[#17181C]">
                      {activeJob.status}
                    </strong>
                    {activeJob.errorMessage
                      ? ` — ${activeJob.errorMessage}`
                      : ''}
                  </p>
                )}

                <Textarea
                  id="ai-draft-editor"
                  label="Editable AI reply draft"
                  placeholder="Generate a Gemini draft or edit messaging here..."
                  value={draftText}
                  onChange={(e) => {
                    draftDirtyRef.current = true;
                    setDraftText(e.target.value);
                  }}
                  maxLength={2000}
                />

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
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
