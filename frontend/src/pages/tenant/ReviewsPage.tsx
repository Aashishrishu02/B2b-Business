import { useState, type FormEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  MessageSquareText,
  RefreshCw,
  Search,
  Send,
  Star,
} from 'lucide-react';
import { extractApiError } from '../../api/errors';
import { googleApi } from '../../api/google.api';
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
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import {
  OrganizationRole,
  ReviewStatus,
  type BusinessReviewItem,
} from '../../types/api';

const ratingOptions = [
  { label: 'All ratings', value: '' },
  { label: '5 stars', value: '5' },
  { label: '4 stars', value: '4' },
  { label: '3 stars', value: '3' },
  { label: '2 stars', value: '2' },
  { label: '1 star', value: '1' },
];

export function ReviewsPage() {
  const { activeOrg, hasRole } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;
  const canPublishReply = hasRole([
    OrganizationRole.OWNER,
    OrganizationRole.ADMIN,
    OrganizationRole.MANAGER,
  ]);

  const [locationId, setLocationId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [ratingFilter, setRatingFilter] = useState('');
  const [unansweredOnly, setUnansweredOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [selectedReview, setSelectedReview] =
    useState<BusinessReviewItem | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      const [locations, reviewsRes] = await Promise.all([
        googleApi.listLocations(orgId),
        googleApi.listReviews(orgId, {
          page,
          limit: 20,
          ...(locationId ? { locationId } : {}),
          ...(ratingFilter ? { rating: Number(ratingFilter) } : {}),
          ...(unansweredOnly ? { unansweredOnly: true } : {}),
          ...(searchQuery.trim() ? { search: searchQuery.trim() } : {}),
        }),
      ]);
      return { locations, reviewsRes };
    },
    [orgId, locationId, ratingFilter, unansweredOnly, searchQuery, page],
    { enabled: Boolean(orgId) },
  );

  if (loading && !data) {
    return <LoadingState label="Loading Google Business Profile reviews..." />;
  }

  const locations = data?.locations ?? [];
  const reviews = data?.reviewsRes.items ?? [];
  const meta = data?.reviewsRes.meta;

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
          <h1 className="text-xl font-semibold tracking-tight text-[#17191E]">
            Reviews &amp; Reputation
          </h1>
          <p className="mt-0.5 text-xs text-[#646973]">
            Synced customer reviews, star ratings, reply status, and authorized
            owner responses.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void reload()}>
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

      {(error || actionError) && (
        <Alert tone="error">{actionError ?? error}</Alert>
      )}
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
                className="h-9 w-full rounded-lg border border-[#DCD8CF] bg-white pr-3 pl-9 text-xs text-[#17191E] placeholder:text-[#9CA3AF] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <select
              value={locationId}
              onChange={(e) => {
                setLocationId(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by location"
              className="h-9 rounded-lg border border-[#DCD8CF] bg-white px-3 text-xs text-[#17191E]"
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
              className="h-9 rounded-lg border border-[#DCD8CF] bg-white px-3 text-xs text-[#17191E]"
            >
              {ratingOptions.map((opt) => (
                <option key={opt.label} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <label className="flex h-9 items-center gap-2 rounded-lg border border-[#DCD8CF] bg-[#FAF9F6] px-3 text-xs text-[#17191E]">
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
                Select any review to inspect details or publish an owner reply.
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <span className="px-2 text-xs text-[#646973]">
                Page {page}{' '}
                {meta ? `of ${Math.max(1, meta.totalPages)}` : ''}
              </span>
              <Button
                variant="outline"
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
              <div className="divide-y divide-[#EFECE6]">
                {reviews.map((rev) => {
                  const isSelected = selectedReview?.id === rev.id;
                  const isAnswered = Boolean(rev.publishedReply);
                  return (
                    <div
                      key={rev.id}
                      onClick={() => {
                        setSelectedReview(rev);
                        setReplyDraft(rev.publishedReply ?? '');
                      }}
                      className={`cursor-pointer rounded-lg p-3.5 transition-colors ${
                        isSelected ? 'bg-[#EFF6FF]' : 'hover:bg-[#FAF9F6]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[#17191E]">
                            {rev.reviewerName ??
                              (rev.isAnonymous
                                ? 'Anonymous Reviewer'
                                : 'Google User')}
                          </p>
                          <p className="text-[11px] text-[#646973]">
                            {rev.location?.name ?? 'Location'} ·{' '}
                            {rev.googleCreatedAt
                              ? new Date(
                                  rev.googleCreatedAt,
                                ).toLocaleDateString()
                              : 'Unknown date'}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <Badge tone="warning">{rev.starRating}★</Badge>
                          <Badge tone={isAnswered ? 'success' : 'neutral'}>
                            {isAnswered ? 'Replied' : rev.status}
                          </Badge>
                        </div>
                      </div>

                      {rev.comment && (
                        <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-[#374151]">
                          {rev.comment}
                        </p>
                      )}

                      {rev.publishedReply && (
                        <div className="mt-2 rounded-md border border-[#E6E4DE] bg-white px-3 py-2 text-xs text-[#4B5563]">
                          <span className="font-semibold text-[#17191E]">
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

        {/* Review Detail & Owner Reply */}
        <Card>
          <CardHeader>
            <CardTitle>Review &amp; Owner Reply</CardTitle>
            <CardDescription>
              Publish or update an authorized owner response on Google.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!selectedReview ? (
              <EmptyState
                icon={Star}
                title="No review selected"
                description="Click a review from the list to inspect its full text and reply status."
              />
            ) : (
              <div className="space-y-4 text-xs">
                <div>
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-[#17191E]">
                      {selectedReview.reviewerName ?? 'Google User'}
                    </p>
                    <Badge tone="warning">{selectedReview.starRating}★</Badge>
                  </div>
                  <p className="text-[11px] text-[#646973]">
                    {selectedReview.location?.name} ·{' '}
                    {selectedReview.googleCreatedAt
                      ? new Date(
                          selectedReview.googleCreatedAt,
                        ).toLocaleString()
                      : ''}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap leading-relaxed text-[#17191E]">
                    {selectedReview.comment ?? '(Rating only, no comment)'}
                  </p>
                </div>

                {selectedReview.publishedReply && (
                  <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-3 text-[#065F46]">
                    <p className="font-semibold">Published Business Reply</p>
                    <p className="mt-1 whitespace-pre-wrap">
                      {selectedReview.publishedReply}
                    </p>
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
                      label="Owner response"
                      placeholder="Write a helpful, professional response..."
                      value={replyDraft}
                      onChange={(e) => setReplyDraft(e.target.value)}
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
                  <Alert tone="info">
                    OWNER, ADMIN, or MANAGER role required to publish replies.
                  </Alert>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
