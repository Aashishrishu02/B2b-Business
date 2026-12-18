import { useDebouncedSearch } from '../../hooks/useDebouncedSearch';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BotMessageSquare,
  ChevronLeft,
  ChevronRight,
  MessageSquareText,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Sparkles,
  Star,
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
import { useToast } from '../../components/ui/toast-context';
import {
  PERMISSION_KEYS,
  hasTenantPermission,
} from '../../constants/permissions';
import { replyPublishingApi } from '../../api/reply-publishing.api';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges';
import {
  AI_MAX_CONSECUTIVE_POLL_ERRORS,
  AI_MAX_POLL_ITERATIONS,
  AI_SINGLE_POLL_INTERVAL_MS,
  isAiJobActiveStatus,
  shouldApplyCompletedJobDraft,
} from '../../lib/ai-polling';
import { cn } from '../../lib/cn';
import {
  OrganizationRole,
  ReviewStatus,
  UsageMetricType,
  type AiJobStatusItem,
  type BrandTone,
  type BusinessReviewItem,
  type ReviewAiAnalysis,
} from '../../types/api';

const ratingOptions = [
  { label: 'All ratings', value: '' },
  { label: '5 stars', value: '5' },
  { label: '4 stars', value: '4' },
  { label: '3 stars', value: '3' },
  { label: '2 stars', value: '2' },
  { label: '1 star', value: '1' },
];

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

export function ReviewsPage() {
  const { activeOrg, hasRole } = useAuth();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const orgId = activeOrg?.organization.id ?? null;
  const effectivePerms = activeOrg?.membership.effectivePermissions;
  const canPublishReply = effectivePerms
    ? hasTenantPermission(effectivePerms, PERMISSION_KEYS.REVIEWS_PUBLISH)
    : hasRole([
        OrganizationRole.OWNER,
        OrganizationRole.ADMIN,
        OrganizationRole.MANAGER,
        OrganizationRole.BUSINESS_MANAGER,
      ]);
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

  const [locationId, setLocationId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [ratingFilter, setRatingFilter] = useState(() => searchParams.get('rating') ?? '');
  const [unansweredOnly, setUnansweredOnly] = useState(
    () => searchParams.get('unansweredOnly') === 'true',
  );
  const [draftOnly, setDraftOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [selectedReview, setSelectedReview] =
    useState<BusinessReviewItem | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [selectedAnalysis, setSelectedAnalysis] =
    useState<ReviewAiAnalysis | null>(null);
  const [activeAiJob, setActiveAiJob] = useState<AiJobStatusItem | null>(null);

  const [tone, setTone] = useState<BrandTone>('PROFESSIONAL');
  const [brandVoice, setBrandVoice] = useState('');
  const [draftsByReview, setDraftsByReview] = useState<Record<string, string>>({});
  const [dirtyByReview, setDirtyByReview] = useState<Record<string, boolean>>({});
  const [publishing, setPublishing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionInfo, setActionInfo] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const selectedReviewIdRef = useRef<string | null>(null);
  const dirtyMapRef = useRef<Record<string, boolean>>({});
  const actionPendingRef = useRef(false);
  const hasAnyUnsavedDraft = Object.values(dirtyByReview).some(Boolean);
  useUnsavedChanges(
    hasAnyUnsavedDraft,
    'You have unsaved review reply drafts. Discard changes and leave?',
  );

  const replyDraft = selectedReview
    ? draftsByReview[selectedReview.id] ??
      selectedReview.aiDraft ??
      selectedReview.publishedReply ??
      ''
    : '';

  const setReplyDraftFor = useCallback((reviewId: string, value: string, markDirty = true) => {
    setDraftsByReview((prev) => ({ ...prev, [reviewId]: value }));
    dirtyMapRef.current[reviewId] = markDirty;
    setDirtyByReview((prev) => ({ ...prev, [reviewId]: markDirty }));
  }, []);

  const search = useDebouncedSearch(searchQuery);
  const options = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      const [locations, aiStatus, usage] = await Promise.all([
        hasTenantPermission(effectivePerms, PERMISSION_KEYS.LOCATIONS_VIEW)
          ? googleApi.listLocations(orgId)
          : Promise.resolve([]),
        googleApi.getAiStatus(orgId),
        hasTenantPermission(effectivePerms, PERMISSION_KEYS.DASHBOARD_VIEW)
          ? billingApi.getOrganizationUsage(orgId)
          : Promise.resolve(null),
      ]);
      return { locations, aiStatus, usage };
    },
    [orgId, effectivePerms],
    { enabled: Boolean(orgId), cacheKey: 'tenant-review-options' },
  );
  const list = useAsyncQuery(
    async () =>
      orgId
        ? googleApi.listReviews(orgId, {
            page,
            limit: 20,
            ...(locationId ? { locationId } : {}),
            ...(ratingFilter ? { rating: Number(ratingFilter) } : {}),
            ...(unansweredOnly ? { unansweredOnly: true } : {}),
            ...(search ? { search } : {}),
          })
        : null,
    [orgId, locationId, ratingFilter, unansweredOnly, search, page],
    { enabled: Boolean(orgId), cacheKey: 'tenant-reviews' },
  );
  const reloadList = list.reload;
  const reloadOptions = options.reload;
  const reload = useCallback(async () => {
    await Promise.all([reloadList(), reloadOptions()]);
  }, [reloadList, reloadOptions]);
  const error = list.error ?? options.error;
  const data = options.data;

  const aiJobIsRunning = Boolean(
    activeAiJob && isAiJobActiveStatus(activeAiJob.status),
  );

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
          setActiveAiJob(null);
          setActionInfo(
            'AI task is still processing in the background. Click Refresh in a moment to view results.',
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
          setActiveAiJob(res.latestJob);
          if (res.latestJob.status === 'COMPLETED') {
            setActionInfo(null);
            if (shouldApplyCompletedJobDraft(res.latestJob, res.aiDraft)) {
              setReplyDraftFor(targetReviewId, res.aiDraft!, false);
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
            const msg =
              res.latestJob.mode === 'ANALYZE'
                ? 'Gemini review analysis completed.'
                : 'Gemini reply draft generated and saved.';
            setActionSuccess(msg);
            toast.success(msg);
            await reload();
          } else if (res.latestJob.status === 'FAILED') {
            setActionInfo(null);
            const errMsg =
              res.latestJob.errorMessage ?? 'Gemini AI background task failed.';
            setActionError(errMsg);
            toast.error(errMsg);
          }
        }
      } catch {
        if (cancelled) return;
        consecutiveErrors += 1;
        if (consecutiveErrors >= AI_MAX_CONSECUTIVE_POLL_ERRORS) {
          stopPollingWith(() => {
            setActiveAiJob(null);
            setActionInfo(null);
            setActionError(
              'Lost connection while checking AI job status. Click Refresh to check again.',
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
  }, [orgId, selectedReview?.id, aiJobIsRunning, reload, setReplyDraftFor, toast]);

  const locations = data?.locations ?? [];
  const rawReviews = useMemo(() => list.data?.items ?? [], [list.data?.items]);
  const reviews = useMemo(
    () =>
      draftOnly
        ? rawReviews.filter((r) => !r.publishedReply && Boolean(r.aiDraft))
        : rawReviews,
    [rawReviews, draftOnly],
  );
  const meta = list.data?.meta;
  const aiStatus = data?.aiStatus ?? null;
  const aiMetric = data?.usage?.metrics.find(
    (m) => m.metricType === UsageMetricType.AI_RESPONSES_GENERATED,
  );

  const selectReview = useCallback(
    async (rev: BusinessReviewItem, openDrawerOnMobile = true) => {
      selectedReviewIdRef.current = rev.id;
      setSelectedReview(rev);
      setSelectedAnalysis(rev.aiAnalysis ?? null);
      if (openDrawerOnMobile && typeof window !== 'undefined' && window.innerWidth < 1024) {
        setMobileDetailOpen(true);
      }
      setActiveAiJob(null);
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
          setActiveAiJob(res.latestJob);
          if (!dirtyMapRef.current[rev.id] && res.aiDraft && !rev.publishedReply) {
            setDraftsByReview((prev) => ({
              ...prev,
              [rev.id]: prev[rev.id] ?? res.aiDraft!,
            }));
          }
        } catch {
          // Non-blocking lookup
        }
      }
    },
    [orgId],
  );

  // Keyboard inbox navigation (ArrowDown / ArrowUp / j / k) when focus is not in a form field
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
      if (reviews.length === 0) return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        const idx = selectedReview
          ? reviews.findIndex((r) => r.id === selectedReview.id)
          : -1;
        const next = reviews[Math.min(reviews.length - 1, idx + 1)] ?? reviews[0];
        if (next) void selectReview(next, false);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        const idx = selectedReview
          ? reviews.findIndex((r) => r.id === selectedReview.id)
          : 0;
        const prev = reviews[Math.max(0, idx - 1)] ?? reviews[0];
        if (prev) void selectReview(prev, false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [reviews, selectedReview, selectReview]);

  const handleSyncLocationReviews = async () => {
    if (!orgId || !locationId || actionPendingRef.current) return;
    actionPendingRef.current = true;
    setSyncing(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await googleApi.syncLocationReviews(orgId, locationId);
      const msg = `Synced ${res.totalFetched} review(s) (${res.newlyInserted} newly imported).`;
      setActionSuccess(msg);
      toast.success(msg);
      await reload();
    } catch (err) {
      const msg = extractApiError(err).message;
      setActionError(msg);
      toast.error(msg);
    } finally {
      actionPendingRef.current = false;
      setSyncing(false);
    }
  };

  const handleTriggerAi = async (
    mode: 'ANALYZE' | 'GENERATE_DRAFT' | 'REGENERATE_DRAFT',
  ) => {
    if (!orgId || !selectedReview || actionPendingRef.current) return;
    actionPendingRef.current = true;
    setAiBusy(true);
    setActionError(null);
    setActionSuccess(null);
    setActionInfo(null);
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
      setActiveAiJob(job);
      setActionInfo(
        job.deduplicated
          ? 'An AI task for this review is already queued or running.'
          : mode === 'ANALYZE'
            ? 'Queued Gemini review analysis...'
            : 'Queued Gemini AI reply draft generation...',
      );
    } catch (err) {
      const msg = extractApiError(err).message;
      setActionError(msg);
      toast.error(msg);
    } finally {
      actionPendingRef.current = false;
      setAiBusy(false);
    }
  };

  const handleQueueApprovedPublish = async () => {
    if (!selectedReview || !canPublishReply || actionPendingRef.current) return;
    actionPendingRef.current = true;
    setPublishing(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await replyPublishingApi.requestPublish('tenant', selectedReview.id, {
        confirmed: true,
        expectedReviewRevision: selectedReview.reviewRevision ?? 1,
        expectedDraftVersion: selectedReview.draftVersion ?? 0,
        expectedAutomationVersion: selectedReview.automationVersion ?? 0,
      });
      const msg = 'Approved reply queued for Google Business Profile publishing.';
      setActionSuccess(msg);
      toast.success(msg);
      await reload();
    } catch (err) {
      const msg = extractApiError(err).message;
      setActionError(msg);
      toast.error(msg);
    } finally {
      actionPendingRef.current = false;
      setPublishing(false);
    }
  };

  const handlePublishReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId || !selectedReview || !replyDraft.trim() || actionPendingRef.current) return;
    actionPendingRef.current = true;
    setPublishing(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const updated = await googleApi.publishReviewReply(
        orgId,
        selectedReview.locationId,
        selectedReview.id,
        replyDraft.trim(),
      );
      setSelectedReview(updated);
      setDraftsByReview((prev) => {
        const next = { ...prev };
        delete next[selectedReview.id];
        return next;
      });
      dirtyMapRef.current[selectedReview.id] = false;
      setDirtyByReview((prev) => ({ ...prev, [selectedReview.id]: false }));
      const msg = 'Owner reply published to Google Business Profile.';
      setActionSuccess(msg);
      toast.success(msg);
      await reload();
    } catch (err) {
      const msg = extractApiError(err).message;
      setActionError(msg);
      toast.error(msg);
    } finally {
      actionPendingRef.current = false;
      setPublishing(false);
    }
  };

  const detailContent = !selectedReview ? (
    <EmptyState
      icon={Star}
      title="No review selected"
      description="Click a review from the inbox or use ↑ / ↓ keys to inspect sentiment, AI drafts, and reply."
    />
  ) : (
    <div className="space-y-4 text-xs">
      <div className="rounded-xl border border-border-subtle bg-surface-subtle p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-ink">
              {selectedReview.reviewerName ?? 'Google User'}
            </p>
            <p className="mt-0.5 text-[11px] text-muted">
              {selectedReview.location?.name} ·{' '}
              {selectedReview.googleCreatedAt
                ? new Date(selectedReview.googleCreatedAt).toLocaleString()
                : ''}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <Badge tone="warning">{selectedReview.starRating}★</Badge>
            <Badge tone={sentimentTone(selectedReview.sentiment)}>
              {selectedReview.sentiment}
            </Badge>
          </div>
        </div>
        <p className="mt-2.5 whitespace-pre-wrap leading-relaxed text-ink">
          {selectedReview.comment ?? '(Rating only, no comment)'}
        </p>
      </div>

      {/* Gemini AI Controls */}
      {canDraftAi && (
        <div className="space-y-3 rounded-xl border border-border bg-surface-subtle p-3.5">
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-muted">Response Tone</p>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Reply tone">
              {toneOptions.map((opt) => {
                const active = tone === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setTone(opt.value)}
                    className={cn(
                      'ui-press rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                      active
                        ? 'border-primary-tint-border bg-primary-tint text-primary-ink'
                        : 'border-border bg-surface text-ink-secondary hover:text-ink',
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <input
            id="brand-voice-note"
            type="text"
            aria-label="Brand voice note"
            placeholder="Brand voice note (optional, e.g. mention loyalty program)"
            value={brandVoice}
            onChange={(e) => setBrandVoice(e.target.value)}
            maxLength={400}
            className="h-8 w-full rounded-lg border border-border-input bg-surface px-2.5 text-xs text-ink placeholder:text-muted-light transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!aiStatus?.configured || aiBusy || aiJobIsRunning}
              isLoading={aiBusy && activeAiJob?.mode === 'ANALYZE'}
              onClick={() => void handleTriggerAi('ANALYZE')}
            >
              Analyze Review
            </Button>
            {!selectedReview.aiDraft ? (
              <Button
                type="button"
                size="sm"
                disabled={!aiStatus?.configured || aiBusy || aiJobIsRunning}
                isLoading={aiBusy || aiJobIsRunning}
                onClick={() => void handleTriggerAi('GENERATE_DRAFT')}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Generate Draft
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!aiStatus?.configured || aiBusy || aiJobIsRunning}
                isLoading={aiBusy || aiJobIsRunning}
                onClick={() => void handleTriggerAi('REGENERATE_DRAFT')}
              >
                <RotateCw className="h-3.5 w-3.5" />
                Regenerate Draft
              </Button>
            )}
          </div>

          {(aiBusy || aiJobIsRunning || activeAiJob) && (
            <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface p-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-ink">
                  {activeAiJob ? `Gemini (${activeAiJob.mode})` : 'Submitting to Gemini…'}
                </span>
                <Badge
                  tone={
                    activeAiJob?.status === 'COMPLETED'
                      ? 'success'
                      : activeAiJob?.status === 'FAILED'
                        ? 'danger'
                        : 'info'
                  }
                >
                  {activeAiJob?.status ?? 'QUEUING'}
                </Badge>
              </div>
              {(aiBusy || aiJobIsRunning) && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div className="h-full w-2/3 motion-safe:animate-pulse rounded-full bg-primary" />
                </div>
              )}
              {activeAiJob?.errorMessage && (
                <p className="text-[11px] text-danger-ink">{activeAiJob.errorMessage}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Structured AI Analysis Panel */}
      {selectedAnalysis && (
        <div className="space-y-2 rounded-xl border border-border bg-surface p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-semibold text-ink">Gemini Analysis</span>
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="neutral">{selectedAnalysis.language}</Badge>
              <Badge tone={riskTone(selectedAnalysis.riskLevel)}>
                Risk: {selectedAnalysis.riskLevel}
              </Badge>
              <Badge tone="info">Urgency: {selectedAnalysis.urgency}</Badge>
            </div>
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

      {selectedReview.publishedReply && (
        <div className="rounded-lg border border-success-border bg-success-bg p-3 text-success-ink">
          <p className="font-semibold">Published Business Reply</p>
          <p className="mt-1 whitespace-pre-wrap">{selectedReview.publishedReply}</p>
        </div>
      )}

      {selectedReview.status === ReviewStatus.PUBLISH_QUEUED && (
        <Alert tone="info">
          This reply is currently queued for publishing to Google Business Profile.
        </Alert>
      )}

      {selectedReview.status === ReviewStatus.APPROVED && canPublishReply && (
        <div className="space-y-2 rounded-lg border border-primary-tint-border bg-primary-tint p-3">
          <p className="text-xs text-ink">
            This reply is <strong>APPROVED</strong> and ready for explicit Google Business Profile publishing.
          </p>
          <Button
            type="button"
            size="sm"
            className="w-full"
            isLoading={publishing}
            onClick={() => void handleQueueApprovedPublish()}
          >
            <Send className="h-3.5 w-3.5" />
            Publish Approved Reply
          </Button>
        </div>
      )}

      {selectedReview.status === ReviewStatus.FAILED &&
        selectedReview.lastPublishError && (
          <Alert tone="error">{selectedReview.lastPublishError}</Alert>
        )}

      {canPublishReply ? (
        <form onSubmit={handlePublishReply} className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-muted">
              {dirtyByReview[selectedReview.id]
                ? 'Unsaved local draft preserved'
                : 'Draft editor'}
            </span>
            <span className="text-[11px] tabular-nums text-muted">
              {replyDraft.length} / 4096
            </span>
          </div>
          <Textarea
            id="owner-reply-text"
            label="Editable draft / owner response"
            placeholder="Generate an AI draft or write a helpful response..."
            value={replyDraft}
            onChange={(e) => setReplyDraftFor(selectedReview.id, e.target.value, true)}
            required
            maxLength={4096}
          />
          <Button
            type="submit"
            size="sm"
            className="w-full"
            isLoading={publishing}
          >
            <Send className="h-3.5 w-3.5" />
            {selectedReview.publishedReply
              ? 'Update Google Reply'
              : 'Publish Reply to Google'}
          </Button>
        </form>
      ) : (
        <div className="space-y-2">
          <Textarea
            id="readonly-draft-preview"
            label="Editable draft preview"
            value={replyDraft}
            onChange={(e) => setReplyDraftFor(selectedReview.id, e.target.value, true)}
            placeholder="No AI draft generated yet..."
          />
          <Alert tone="info">
            OWNER, ADMIN, or MANAGER role required to publish replies.
          </Alert>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            Reviews Inbox
          </h1>
          <p className="mt-0.5 text-xs text-muted">
            Synced customer reviews, Gemini AI sentiment analysis &amp; reply
            drafts, and authorized owner responses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={aiStatus?.configured ? 'success' : 'warning'}>
            <BotMessageSquare className="mr-1 h-3 w-3" />
            AI drafts: {aiMetric?.quantity ?? 0}
            {aiMetric?.limitValue !== null && aiMetric?.limitValue !== undefined
              ? ` / ${aiMetric.limitValue}`
              : ''}
          </Badge>
          <Button variant="secondary" size="sm" onClick={() => void reload()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          {canPublishReply && (
            <Button
              size="sm"
              variant="secondary"
              disabled={!locationId}
              isLoading={syncing}
              onClick={() => void handleSyncLocationReviews()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync Selected Location
            </Button>
          )}
        </div>
      </div>

      {aiStatus && !aiStatus.configured && (
        <Alert tone="warning" title="Gemini AI not configured">
          Set a valid <code>GEMINI_API_KEY</code> on the backend server to run
          AI review analysis and reply draft generation.
        </Alert>
      )}
      {(error || actionError) && (
        <Alert tone="error">{actionError ?? error}</Alert>
      )}
      {actionInfo && <Alert tone="info">{actionInfo}</Alert>}
      {actionSuccess && <Alert tone="success">{actionSuccess}</Alert>}

      {/* Filters & Quick Filter Chips */}
      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  id: 'all',
                  label: 'All Reviews',
                  active: !unansweredOnly && !ratingFilter && !draftOnly,
                  onClick: () => {
                    setUnansweredOnly(false);
                    setRatingFilter('');
                    setDraftOnly(false);
                    setPage(1);
                  },
                },
                {
                  id: 'unreplied',
                  label: 'Unreplied',
                  active: unansweredOnly && !ratingFilter && !draftOnly,
                  onClick: () => {
                    setUnansweredOnly(true);
                    setRatingFilter('');
                    setDraftOnly(false);
                    setPage(1);
                  },
                },
                {
                  id: 'drafts',
                  label: 'AI Draft Ready',
                  active: draftOnly,
                  onClick: () => {
                    setDraftOnly((v) => !v);
                    setPage(1);
                  },
                },
                {
                  id: 'five-star',
                  label: '5★ Positive',
                  active: ratingFilter === '5',
                  onClick: () => {
                    setRatingFilter((r) => (r === '5' ? '' : '5'));
                    setPage(1);
                  },
                },
                {
                  id: 'one-star',
                  label: '1★ Escalations',
                  active: ratingFilter === '1',
                  onClick: () => {
                    setRatingFilter((r) => (r === '1' ? '' : '1'));
                    setPage(1);
                  },
                },
              ] as const
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={chip.onClick}
                className={cn(
                  'ui-press rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer',
                  chip.active
                    ? 'border-primary-tint-border bg-primary-tint text-primary-ink'
                    : 'border-border bg-surface-subtle text-ink-secondary hover:bg-surface-muted hover:text-ink',
                )}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div className="grid gap-3 md:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-muted-light" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search reviewer or comment..."
                aria-label="Search reviews"
                className="h-9 w-full rounded-lg border border-border-input bg-surface pr-3 pl-9 text-xs text-ink placeholder:text-muted-light transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>

            <select
              value={locationId}
              onChange={(e) => {
                setLocationId(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by location"
              className="h-9 rounded-lg border border-border-input bg-surface px-3 text-xs text-ink transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            >
              <option value="">All locations</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>

            <select
              value={ratingFilter}
              onChange={(e) => {
                setRatingFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by rating"
              className="h-9 rounded-lg border border-border-input bg-surface px-3 text-xs text-ink transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            >
              {ratingOptions.map((opt) => (
                <option key={opt.label} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <label className="flex h-9 items-center gap-2 rounded-lg border border-border-input bg-surface-subtle px-3 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={unansweredOnly}
                onChange={(e) => {
                  setUnansweredOnly(e.target.checked);
                  setPage(1);
                }}
              />
              Unanswered reviews only
            </label>
          </div>
        </CardContent>
      </Card>

      {/* Inbox Split Pane (Desktop) + Slide-over Drawer (Mobile/Tablet) */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>
                Synced Customer Reviews ({meta?.total ?? reviews.length})
              </CardTitle>
              <CardDescription>
                Use ↑ / ↓ keys or click any review to inspect sentiment, edit a draft, or publish.
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <span className="px-2 text-xs text-muted tabular-nums">
                Page {page} {meta ? `of ${Math.max(1, meta.totalPages)}` : ''}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={!meta || page >= meta.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {list.loading ? (
              <LoadingState label="Loading Google Business Profile reviews..." />
            ) : reviews.length === 0 ? (
              <EmptyState
                icon={MessageSquareText}
                title="No reviews found"
                description="Select a synced location and click Sync Selected Location, or adjust your search/rating filters."
              />
            ) : (
              <div className="divide-y divide-border-subtle" role="listbox" aria-label="Customer reviews">
                {reviews.map((rev) => {
                  const isSelected = selectedReview?.id === rev.id;
                  const isAnswered = Boolean(rev.publishedReply);
                  const hasUnsavedDraft = Boolean(dirtyByReview[rev.id]);
                  return (
                    <button
                      key={rev.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => void selectReview(rev, true)}
                      className={cn(
                        'w-full cursor-pointer rounded-lg p-3.5 text-left transition-colors',
                        isSelected
                          ? 'bg-primary-tint ring-1 ring-inset ring-primary-tint-border'
                          : 'hover:bg-surface-subtle',
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[11px] font-semibold text-ink">
                            {(rev.reviewerName ?? 'G').slice(0, 1).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-ink">
                              {rev.reviewerName ??
                                (rev.isAnonymous
                                  ? 'Anonymous Reviewer'
                                  : 'Google User')}
                            </p>
                            <p className="truncate text-[11px] text-muted">
                              {rev.location?.name ?? 'Location'} ·{' '}
                              {rev.googleCreatedAt
                                ? new Date(rev.googleCreatedAt).toLocaleDateString()
                                : 'Unknown date'}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="warning">{rev.starRating}★</Badge>
                          {rev.sentiment && rev.sentiment !== 'UNKNOWN' && (
                            <Badge tone={sentimentTone(rev.sentiment)}>
                              {rev.sentiment}
                            </Badge>
                          )}
                          {rev.aiAnalysis?.riskLevel && (
                            <Badge tone={riskTone(rev.aiAnalysis.riskLevel)}>
                              Risk: {rev.aiAnalysis.riskLevel}
                            </Badge>
                          )}
                          {hasUnsavedDraft && (
                            <Badge tone="primary">Unsaved draft</Badge>
                          )}
                          {rev.aiDraft && !isAnswered && !hasUnsavedDraft && (
                            <Badge tone="info">AI draft ready</Badge>
                          )}
                          {(() => {
                            const proc = getReviewProcessingBadge(rev);
                            return <Badge tone={proc.tone}>{proc.label}</Badge>;
                          })()}
                        </div>
                      </div>
                      {rev.processingReason && !isAnswered && (
                        <p className="mt-1 text-[11px] text-muted">
                          {rev.processingReason}
                        </p>
                      )}

                      {rev.comment && (
                        <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-ink-secondary">
                          {rev.comment}
                        </p>
                      )}

                      {rev.aiDraft && !rev.publishedReply && (
                        <div className="mt-2 rounded-md border border-primary-tint-border bg-primary-tint px-3 py-2 text-xs text-primary-ink">
                          <span className="font-semibold">AI draft: </span>
                          {rev.aiDraft}
                        </div>
                      )}

                      {rev.publishedReply && (
                        <div className="mt-2 rounded-md border border-border bg-surface px-3 py-2 text-xs text-ink-secondary">
                          <span className="font-semibold text-ink">
                            Owner reply:{' '}
                          </span>
                          {rev.publishedReply}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Desktop Sticky Detail Inspector */}
        <Card className="hidden lg:block lg:sticky lg:top-4 lg:self-start">
          <CardHeader>
            <CardTitle>Review, AI Analysis &amp; Reply</CardTitle>
            <CardDescription>
              Analyze sentiment/risk, generate or edit a Gemini draft, or
              publish an owner reply.
            </CardDescription>
          </CardHeader>
          <CardContent>{detailContent}</CardContent>
        </Card>
      </div>

      {/* Responsive Mobile/Tablet Review Detail Drawer */}
      <Drawer
        open={mobileDetailOpen && Boolean(selectedReview)}
        onClose={() => setMobileDetailOpen(false)}
        title={selectedReview?.reviewerName ?? 'Review Details'}
        description={selectedReview?.location?.name ?? 'Inspect review and draft reply'}
        widthClass="max-w-lg"
      >
        {detailContent}
      </Drawer>
    </div>
  );
}
