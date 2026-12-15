import { useEffect, useRef, useState, type FormEvent } from 'react';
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
import { EmptyState } from '../../components/ui/EmptyState';
import { Textarea } from '../../components/ui/Input';
import { LoadingState } from '../../components/ui/LoadingState';
import {
  PERMISSION_KEYS,
  hasTenantPermission,
} from '../../constants/permissions';
import { replyPublishingApi } from '../../api/reply-publishing.api';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import {
  AI_MAX_CONSECUTIVE_POLL_ERRORS,
  AI_MAX_POLL_ITERATIONS,
  AI_SINGLE_POLL_INTERVAL_MS,
  isAiJobActiveStatus,
  shouldApplyCompletedJobDraft,
} from '../../lib/ai-polling';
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
  const [ratingFilter, setRatingFilter] = useState('');
  const [unansweredOnly, setUnansweredOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [selectedReview, setSelectedReview] =
    useState<BusinessReviewItem | null>(null);
  const [selectedAnalysis, setSelectedAnalysis] =
    useState<ReviewAiAnalysis | null>(null);
  const [activeAiJob, setActiveAiJob] = useState<AiJobStatusItem | null>(null);

  const [tone, setTone] = useState<BrandTone>('PROFESSIONAL');
  const [brandVoice, setBrandVoice] = useState('');
  const [replyDraft, setReplyDraft] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionInfo, setActionInfo] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const selectedReviewIdRef = useRef<string | null>(null);
  const draftDirtyRef = useRef(false);

  const { data, loading, error, reload } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      const [locations, reviewsRes, aiStatus, usage] = await Promise.all([
        hasTenantPermission(effectivePerms, PERMISSION_KEYS.LOCATIONS_VIEW) ? googleApi.listLocations(orgId) : Promise.resolve([]),
        googleApi.listReviews(orgId, {
          page,
          limit: 20,
          ...(locationId ? { locationId } : {}),
          ...(ratingFilter ? { rating: Number(ratingFilter) } : {}),
          ...(unansweredOnly ? { unansweredOnly: true } : {}),
          ...(searchQuery.trim() ? { search: searchQuery.trim() } : {}),
        }),
        googleApi.getAiStatus(orgId),
        hasTenantPermission(effectivePerms, PERMISSION_KEYS.DASHBOARD_VIEW) ? billingApi.getOrganizationUsage(orgId) : Promise.resolve(null),
      ]);
      return { locations, reviewsRes, aiStatus, usage };
    },
    [orgId, locationId, ratingFilter, unansweredOnly, searchQuery, page, effectivePerms],
    { enabled: Boolean(orgId), cacheKey: 'tenant-reviews' },
  );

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
              setReplyDraft(res.aiDraft!);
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
                : 'Gemini reply draft generated and saved.',
            );
            await reload();
          } else if (res.latestJob.status === 'FAILED') {
            setActionInfo(null);
            setActionError(
              res.latestJob.errorMessage ??
                'Gemini AI background task failed.',
            );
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
  }, [orgId, selectedReview?.id, aiJobIsRunning, reload]);

  if (loading && !data) {
    return <LoadingState label="Loading Google Business Profile reviews..." />;
  }

  const locations = data?.locations ?? [];
  const reviews = data?.reviewsRes.items ?? [];
  const meta = data?.reviewsRes.meta;
  const aiStatus = data?.aiStatus ?? null;
  const aiMetric = data?.usage?.metrics.find(
    (m) => m.metricType === UsageMetricType.AI_RESPONSES_GENERATED,
  );

  const selectReview = async (rev: BusinessReviewItem) => {
    selectedReviewIdRef.current = rev.id;
    draftDirtyRef.current = false;
    setSelectedReview(rev);
    setSelectedAnalysis(rev.aiAnalysis ?? null);
    setReplyDraft(rev.aiDraft ?? rev.publishedReply ?? '');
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
        if (!draftDirtyRef.current && res.aiDraft && !rev.publishedReply) {
          setReplyDraft(res.aiDraft);
        }
      } catch {
        // Non-blocking lookup
      }
    }
  };

  const handleSyncLocationReviews = async () => {
    if (!orgId || !locationId) return;
    setSyncing(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await googleApi.syncLocationReviews(orgId, locationId);
      setActionSuccess(
        `Synced ${res.totalFetched} review(s) (${res.newlyInserted} newly imported).`,
      );
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setSyncing(false);
    }
  };

  const handleTriggerAi = async (
    mode: 'ANALYZE' | 'GENERATE_DRAFT' | 'REGENERATE_DRAFT',
  ) => {
    if (!orgId || !selectedReview) return;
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
      setActionError(extractApiError(err).message);
    } finally {
      setAiBusy(false);
    }
  };

  const handleQueueApprovedPublish = async () => {
    if (!selectedReview || !canPublishReply) return;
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
      setActionSuccess('Approved reply queued for Google Business Profile publishing.');
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setPublishing(false);
    }
  };

  const handlePublishReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId || !selectedReview || !replyDraft.trim()) return;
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
      setReplyDraft('');
      setActionSuccess('Owner reply published to Google Business Profile.');
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
            Reviews &amp; Reputation
          </h1>
          <p className="mt-0.5 text-xs text-[#6B7280]">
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

      {/* Filters */}
      <Card>
        <CardContent className="pt-4">
          <div className="grid gap-3 md:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#9CA3AF]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search reviewer or comment..."
                aria-label="Search reviews"
                className="h-9 w-full rounded-lg border border-[#D1D5DB] bg-white pr-3 pl-9 text-xs text-[#17181C] placeholder:text-[#9CA3AF] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
              />
            </div>

            <select
              value={locationId}
              onChange={(e) => {
                setLocationId(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by location"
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
              value={ratingFilter}
              onChange={(e) => {
                setRatingFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by rating"
              className="h-9 rounded-lg border border-[#D1D5DB] bg-white px-3 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
            >
              {ratingOptions.map((opt) => (
                <option key={opt.label} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <label className="flex h-9 items-center gap-2 rounded-lg border border-[#D1D5DB] bg-[#FAFBFC] px-3 text-xs text-[#17181C]">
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

      {/* Review List & Detail */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>
                Synced Customer Reviews ({meta?.total ?? reviews.length})
              </CardTitle>
              <CardDescription>
                Select any review to analyze sentiment, generate an AI draft, or
                publish an owner reply.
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
              <span className="px-2 text-xs text-[#6B7280]">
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
            {reviews.length === 0 ? (
              <EmptyState
                icon={MessageSquareText}
                title="No reviews found"
                description="Select a synced location and click Sync Selected Location, or adjust your search/rating filters."
              />
            ) : (
              <div className="divide-y divide-[#ECEEF1]">
                {reviews.map((rev) => {
                  const isSelected = selectedReview?.id === rev.id;
                  const isAnswered = Boolean(rev.publishedReply);
                  return (
                    <div
                      key={rev.id}
                      onClick={() => void selectReview(rev)}
                      className={`cursor-pointer rounded-lg p-3.5 transition-colors ${
                        isSelected
                          ? 'bg-[#EEF0FF] ring-1 ring-inset ring-[#D4D8FA]'
                          : 'hover:bg-[#FAFBFC]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[#17181C]">
                            {rev.reviewerName ??
                              (rev.isAnonymous
                                ? 'Anonymous Reviewer'
                                : 'Google User')}
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            {rev.location?.name ?? 'Location'} ·{' '}
                            {rev.googleCreatedAt
                              ? new Date(
                                  rev.googleCreatedAt,
                                ).toLocaleDateString()
                              : 'Unknown date'}
                          </p>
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
                          {rev.aiDraft && !isAnswered && (
                            <Badge tone="info">AI draft ready</Badge>
                          )}
                          {(() => {
                            const proc = getReviewProcessingBadge(rev);
                            return (
                              <Badge tone={proc.tone}>{proc.label}</Badge>
                            );
                          })()}
                        </div>
                      </div>
                      {rev.processingReason && !isAnswered && (
                        <p className="mt-1 text-[11px] text-[#6B7280]">
                          {rev.processingReason}
                        </p>
                      )}

                      {rev.comment && (
                        <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-[#374151]">
                          {rev.comment}
                        </p>
                      )}

                      {rev.aiDraft && !rev.publishedReply && (
                        <div className="mt-2 rounded-md border border-[#D4D8FA] bg-[#EEF0FF] px-3 py-2 text-xs text-[#3E48A8]">
                          <span className="font-semibold">AI draft: </span>
                          {rev.aiDraft}
                        </div>
                      )}

                      {rev.publishedReply && (
                        <div className="mt-2 rounded-md border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#4B5563]">
                          <span className="font-semibold text-[#17181C]">
                            Owner reply:{' '}
                          </span>
                          {rev.publishedReply}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Review Detail, AI Analysis & Reply Draft */}
        <Card>
          <CardHeader>
            <CardTitle>Review, AI Analysis &amp; Reply</CardTitle>
            <CardDescription>
              Analyze sentiment/risk, generate or edit a Gemini draft, or
              publish an owner reply.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!selectedReview ? (
              <EmptyState
                icon={Star}
                title="No review selected"
                description="Click a review from the list to inspect its full text, Gemini analysis, and draft reply."
              />
            ) : (
              <div className="space-y-4 text-xs">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-[#17181C]">
                      {selectedReview.reviewerName ?? 'Google User'}
                    </p>
                    <div className="flex items-center gap-1.5">
                      <Badge tone="warning">
                        {selectedReview.starRating}★
                      </Badge>
                      <Badge tone={sentimentTone(selectedReview.sentiment)}>
                        {selectedReview.sentiment}
                      </Badge>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#6B7280]">
                    {selectedReview.location?.name} ·{' '}
                    {selectedReview.googleCreatedAt
                      ? new Date(
                          selectedReview.googleCreatedAt,
                        ).toLocaleString()
                      : ''}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap leading-relaxed text-[#17181C]">
                    {selectedReview.comment ?? '(Rating only, no comment)'}
                  </p>
                </div>

                {/* Gemini AI Controls */}
                {canDraftAi && (
                  <div className="space-y-2.5 rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-3">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <select
                        aria-label="Reply tone"
                        value={tone}
                        onChange={(e) => setTone(e.target.value as BrandTone)}
                        className="h-8 rounded-lg border border-[#D1D5DB] bg-white px-2.5 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
                      >
                        {toneOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            Tone: {opt.label}
                          </option>
                        ))}
                      </select>
                      <input
                        id="brand-voice-note"
                        type="text"
                        aria-label="Brand voice note"
                        placeholder="Brand voice note (optional)"
                        value={brandVoice}
                        onChange={(e) => setBrandVoice(e.target.value)}
                        maxLength={400}
                        className="h-8 rounded-lg border border-[#D1D5DB] bg-white px-2.5 text-xs text-[#17181C] placeholder:text-[#9CA3AF] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
                      />
                    </div>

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
                          disabled={
                            !aiStatus?.configured || aiBusy || aiJobIsRunning
                          }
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
                          disabled={
                            !aiStatus?.configured || aiBusy || aiJobIsRunning
                          }
                          isLoading={aiBusy || aiJobIsRunning}
                          onClick={() =>
                            void handleTriggerAi('REGENERATE_DRAFT')
                          }
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          Regenerate Draft
                        </Button>
                      )}
                    </div>

                    {activeAiJob && (
                      <p className="text-[11px] text-[#6B7280]">
                        AI Job ({activeAiJob.mode}):{' '}
                        <strong className="text-[#17181C]">
                          {activeAiJob.status}
                        </strong>
                        {activeAiJob.errorMessage
                          ? ` — ${activeAiJob.errorMessage}`
                          : ''}
                      </p>
                    )}
                  </div>
                )}

                {/* Structured AI Analysis Panel */}
                {selectedAnalysis && (
                  <div className="space-y-2 rounded-xl border border-[#E5E7EB] bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-semibold text-[#17181C]">
                        Gemini Analysis
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone="neutral">
                          {selectedAnalysis.language}
                        </Badge>
                        <Badge tone={riskTone(selectedAnalysis.riskLevel)}>
                          Risk: {selectedAnalysis.riskLevel}
                        </Badge>
                        <Badge tone="info">
                          Urgency: {selectedAnalysis.urgency}
                        </Badge>
                      </div>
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

                {selectedReview.publishedReply && (
                  <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-3 text-[#065F46]">
                    <p className="font-semibold">Published Business Reply</p>
                    <p className="mt-1 whitespace-pre-wrap">
                      {selectedReview.publishedReply}
                    </p>
                  </div>
                )}

                {selectedReview.status === ReviewStatus.PUBLISH_QUEUED && (
                  <Alert tone="info">
                    This reply is currently queued for publishing to Google Business Profile.
                  </Alert>
                )}

                {selectedReview.status === ReviewStatus.APPROVED &&
                  canPublishReply && (
                    <div className="space-y-2 rounded-lg border border-[#D4D8FA] bg-[#EEF0FF]/40 p-3">
                      <p className="text-xs text-[#17181C]">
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
                    <Alert tone="error">
                      {selectedReview.lastPublishError}
                    </Alert>
                  )}

                {canPublishReply ? (
                  <form onSubmit={handlePublishReply} className="space-y-3">
                    <Textarea
                      id="owner-reply-text"
                      label="Editable draft / owner response"
                      placeholder="Generate an AI draft or write a helpful response..."
                      value={replyDraft}
                      onChange={(e) => {
                        draftDirtyRef.current = true;
                        setReplyDraft(e.target.value);
                      }}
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
                      onChange={(e) => {
                        draftDirtyRef.current = true;
                        setReplyDraft(e.target.value);
                      }}
                      placeholder="No AI draft generated yet..."
                    />
                    <Alert tone="info">
                      OWNER, ADMIN, or MANAGER role required to publish replies.
                    </Alert>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
