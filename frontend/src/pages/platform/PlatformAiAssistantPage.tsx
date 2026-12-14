import { useEffect, useMemo, useState } from 'react';
import {
  BotMessageSquare,
  CheckCircle2,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import { platformApi } from '../../api/client';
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
import { LoadingState } from '../../components/ui/LoadingState';
import {
  PERMISSION_KEYS,
  hasPlatformPermission,
} from '../../constants/permissions';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import type { BrandTone, BusinessReviewItem } from '../../types/api';

const TONE_OPTIONS: Array<{ label: string; value: BrandTone }> = [
  { label: 'Professional', value: 'PROFESSIONAL' },
  { label: 'Warm & Friendly', value: 'WARM' },
  { label: 'Concise', value: 'CONCISE' },
  { label: 'Empathetic', value: 'EMPATHETIC' },
  { label: 'Apologetic', value: 'APOLOGETIC' },
];

export function PlatformAiAssistantPage() {
  const {
    admin,
    businesses,
    activeBusinessId,
    activeLocationId,
    selectBusiness,
  } = usePlatformAuth();

  const resolvedBusinessId = activeBusinessId ?? businesses[0]?.id ?? null;

  useEffect(() => {
    if (!activeBusinessId && resolvedBusinessId) {
      selectBusiness(resolvedBusinessId);
    }
  }, [activeBusinessId, resolvedBusinessId, selectBusiness]);

  const canGenerate = hasPlatformPermission(admin, PERMISSION_KEYS.AI_GENERATE);
  const canReply = hasPlatformPermission(admin, PERMISSION_KEYS.REVIEWS_REPLY);

  const [search, setSearch] = useState('');
  const [ratingFilter, setRatingFilter] = useState('');
  const [unansweredOnly, setUnansweredOnly] = useState(false);
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [tone, setTone] = useState<BrandTone>('PROFESSIONAL');
  const [customInstructions, setCustomInstructions] = useState('');
  const [draftText, setDraftText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const statusQuery = useAsyncQuery(
    async () => {
      if (!resolvedBusinessId) return null;
      const res = await platformApi.get<{
        data: { configured: boolean; model: string };
      }>(`/platform/google/${resolvedBusinessId}/ai/status`);
      return res.data.data;
    },
    [resolvedBusinessId],
    { enabled: Boolean(resolvedBusinessId) },
  );

  const reviewsQuery = useAsyncQuery(
    async () => {
      if (!resolvedBusinessId) return { items: [] as BusinessReviewItem[] };
      return platformApiService.listBusinessReviews(resolvedBusinessId, {
        page: 1,
        limit: 50,
        ...(activeLocationId ? { locationId: activeLocationId } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(ratingFilter ? { rating: Number(ratingFilter) } : {}),
        ...(unansweredOnly ? { unansweredOnly: true } : {}),
      });
    },
    [resolvedBusinessId, activeLocationId, search, ratingFilter, unansweredOnly],
    { enabled: Boolean(resolvedBusinessId) },
  );

  const reviews = useMemo(
    () => reviewsQuery.data?.items ?? [],
    [reviewsQuery.data?.items],
  );

  const selectedReview = useMemo(
    () =>
      reviews.find((r) => r.id === selectedReviewId) ?? reviews[0] ?? null,
    [reviews, selectedReviewId],
  );

  const handleSelectReview = (rev: BusinessReviewItem) => {
    setSelectedReviewId(rev.id);
    setDraftText(rev.aiDraft ?? rev.publishedReply ?? '');
    setActionError(null);
  };

  const handleGenerate = async (regenerate = false) => {
    if (!resolvedBusinessId || !selectedReview) return;
    setBusy(regenerate ? 'Regenerating AI reply...' : 'Generating AI reply...');
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await platformApi.post<{
        data: { aiDraft: string; aiDraftModel?: string };
      }>(
        `/platform/google/${resolvedBusinessId}/reviews/${selectedReview.id}/generate-draft`,
        {
          tone,
          ...(customInstructions.trim()
            ? { brandVoice: customInstructions.trim() }
            : {}),
          ...(regenerate ? { regenerateReason: 'User requested regeneration' } : {}),
        },
      );
      setDraftText(res.data.data.aiDraft);
      setActionNotice(
        `AI draft generated${res.data.data.aiDraftModel ? ` (${res.data.data.aiDraftModel})` : ''}. Review before saving or submitting.`,
      );
      await reviewsQuery.reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const handleSaveDraft = async (submitForApproval: boolean) => {
    if (!resolvedBusinessId || !selectedReview) return;
    setBusy(submitForApproval ? 'Submitting for approval...' : 'Saving draft...');
    setActionError(null);
    setActionNotice(null);
    try {
      await platformApi.post(
        `/platform/google/${resolvedBusinessId}/reviews/${selectedReview.id}/save-draft`,
        {
          draft: draftText,
          submitForApproval,
        },
      );
      setActionNotice(
        submitForApproval
          ? 'Draft submitted to the Approval Queue.'
          : 'Reply draft saved.',
      );
      await reviewsQuery.reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusy(null);
    }
  };

  if (!resolvedBusinessId) {
    return (
      <EmptyState
        icon={BotMessageSquare}
        title="No business selected"
        description="Select a business in the workspace switcher to use the AI Review Assistant."
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
            AI Review Assistant
          </h1>
          <p className="text-xs text-[#6B7280]">
            Select a review, choose brand tone, generate or refine AI replies,
            and route drafts to the Approval Queue.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {statusQuery.data && (
            <Badge tone={statusQuery.data.configured ? 'success' : 'warning'}>
              {statusQuery.data.configured
                ? `Gemini Ready (${statusQuery.data.model})`
                : 'Gemini Not Configured'}
            </Badge>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void reviewsQuery.reload()}
            disabled={reviewsQuery.loading}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {statusQuery.data && !statusQuery.data.configured && (
        <Alert tone="warning">
          Gemini AI provider is not configured. AI reply generation will return
          a provider error rather than fabricated responses.
        </Alert>
      )}

      {actionError && <Alert tone="error">{actionError}</Alert>}
      {actionNotice && <Alert tone="success">{actionNotice}</Alert>}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Review selection */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Reviews ({reviews.length})</CardTitle>
            <CardDescription>
              Filter and select a persisted review to draft or inspect its reply.
            </CardDescription>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reviewer or comment..."
                aria-label="Search reviews"
                className="h-8 flex-1 rounded-md border border-[#D1D5DB] bg-white px-2.5 text-xs"
              />
              <select
                value={ratingFilter}
                onChange={(e) => setRatingFilter(e.target.value)}
                aria-label="Filter by star rating"
                className="h-8 rounded-md border border-[#D1D5DB] bg-white px-2 text-xs"
              >
                <option value="">All stars</option>
                {[5, 4, 3, 2, 1].map((s) => (
                  <option key={s} value={String(s)}>
                    {s}★
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-[#374151]">
                <input
                  type="checkbox"
                  checked={unansweredOnly}
                  onChange={(e) => setUnansweredOnly(e.target.checked)}
                />
                Unreplied
              </label>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 max-h-[540px] overflow-y-auto">
            {reviewsQuery.loading && !reviews.length ? (
              <LoadingState label="Loading reviews..." />
            ) : reviews.length === 0 ? (
              <EmptyState
                icon={BotMessageSquare}
                title="No matching reviews"
                description="Adjust filters or sync Google locations to import reviews."
              />
            ) : (
              reviews.map((rev) => {
                const isSelected = selectedReview?.id === rev.id;
                return (
                  <button
                    key={rev.id}
                    type="button"
                    onClick={() => handleSelectReview(rev)}
                    className={`w-full rounded-lg border p-3 text-left text-xs transition-colors ${
                      isSelected
                        ? 'border-[#5E6AD2] bg-[#EEF0FF]'
                        : 'border-[#ECEEF1] bg-white hover:bg-[#F9FAFB]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#17181C]">
                        {rev.reviewerName ?? 'Anonymous'} · {rev.starRating}★
                      </span>
                      <Badge tone={rev.publishedReply ? 'success' : 'warning'}>
                        {rev.publishedReply ? 'REPLIED' : rev.status}
                      </Badge>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[#4B5563]">
                      {rev.comment || 'No written comment.'}
                    </p>
                  </button>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Right: AI Response Composer */}
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>AI Response Studio</CardTitle>
            <CardDescription>
              {selectedReview
                ? `Drafting reply for ${selectedReview.reviewerName ?? 'Customer'} (${selectedReview.starRating}★)`
                : 'Select a review on the left to begin.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!selectedReview ? (
              <p className="text-xs text-[#6B7280]">
                No review selected.
              </p>
            ) : (
              <>
                <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#17181C]">
                      {selectedReview.reviewerName ?? 'Anonymous'}
                    </span>
                    <Badge tone="neutral">{selectedReview.starRating}★</Badge>
                    <Badge tone="info">{selectedReview.sentiment}</Badge>
                    {selectedReview.location && (
                      <span className="text-[#6B7280]">
                        · {selectedReview.location.name}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-[#374151]">
                    {selectedReview.comment || 'No written comment.'}
                  </p>
                  {selectedReview.publishedReply && (
                    <div className="mt-2 rounded border border-[#A7F3D0] bg-[#ECFDF5] p-2 text-[#065F46]">
                      Published reply: {selectedReview.publishedReply}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-[#374151]">
                    Brand tone
                    <select
                      value={tone}
                      onChange={(e) => setTone(e.target.value as BrandTone)}
                      className="h-9 w-full rounded-md border border-[#D1D5DB] bg-white px-2.5 text-xs"
                    >
                      {TONE_OPTIONS.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[#374151]">
                    Custom instructions (optional)
                    <input
                      type="text"
                      value={customInstructions}
                      onChange={(e) => setCustomInstructions(e.target.value)}
                      placeholder="e.g. Mention weekend hours or invite back"
                      className="h-9 w-full rounded-md border border-[#D1D5DB] bg-white px-2.5 text-xs"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => void handleGenerate(false)}
                    disabled={!canGenerate || Boolean(busy)}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {busy || 'Generate AI Reply'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleGenerate(true)}
                    disabled={!canGenerate || Boolean(busy)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Regenerate
                  </Button>
                </div>

                <label className="block space-y-1 text-xs font-medium text-[#374151]">
                  Reply draft
                  <textarea
                    rows={5}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    placeholder="Generated or manually written reply will appear here..."
                    className="w-full rounded-md border border-[#D1D5DB] bg-white p-2.5 text-xs text-[#17181C]"
                  />
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleSaveDraft(false)}
                    disabled={!canReply || !draftText.trim() || Boolean(busy)}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Save Draft
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void handleSaveDraft(true)}
                    disabled={!canReply || !draftText.trim() || Boolean(busy)}
                  >
                    <Send className="h-3.5 w-3.5" />
                    Submit for Approval
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
