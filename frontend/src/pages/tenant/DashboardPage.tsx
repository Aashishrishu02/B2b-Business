import {
  ArrowRight,
  BarChart3,
  CreditCard,
  Link2,
  MapPin,
  MessageSquareText,
  RefreshCw,
  Star,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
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
import { LoadingState } from '../../components/ui/LoadingState';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { useOrganizationOverview } from '../../hooks/useOrganizationOverview';

export function DashboardPage() {
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;

  const {
    details,
    subscription,
    loading: overviewLoading,
    error: overviewError,
    reload: reloadOverview,
  } = useOrganizationOverview(orgId);

  const {
    data: gbpDashboard,
    loading: gbpLoading,
    error: gbpError,
    reload: reloadGbp,
  } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      return googleApi.getDashboard(orgId);
    },
    [orgId],
    { enabled: Boolean(orgId) },
  );

  if ((overviewLoading || gbpLoading) && !gbpDashboard && !details) {
    return <LoadingState label="Loading workspace overview..." />;
  }

  const refreshAll = async () => {
    await Promise.all([reloadOverview(), reloadGbp()]);
  };

  const connectedAccounts = gbpDashboard?.connectedGoogleAccounts ?? 0;
  const totalLocations = gbpDashboard?.totalLocations ?? 0;
  const totalReviews = gbpDashboard?.totalReviews ?? 0;
  const unansweredReviews = gbpDashboard?.unansweredReviews ?? 0;
  const averageRating = gbpDashboard?.averageRating ?? null;
  const recentReviews = gbpDashboard?.recentReviews ?? [];
  const locations = gbpDashboard?.locations ?? [];
  const ratingDistribution = (gbpDashboard?.ratingDistribution ?? []).map(
    (item) => ({
      name: `${item.rating}★`,
      reviews: item.count,
    }),
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17191E]">
            {activeOrg?.organization.name ?? 'Workspace Overview'}
          </h1>
          <p className="mt-0.5 text-xs text-[#646973]">
            Live PostgreSQL metrics from synced Google Business Profile
            accounts, locations, and reviews.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subscription ? (
            <Badge tone="success">
              {subscription.plan.name} · {subscription.status}
            </Badge>
          ) : (
            <Badge tone="neutral">No active subscription plan</Badge>
          )}
          <Button variant="outline" size="sm" onClick={() => void refreshAll()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {(overviewError || gbpError) && (
        <Alert tone="error">{gbpError ?? overviewError}</Alert>
      )}

      {/* Connect Google CTA when no connection exists */}
      {gbpDashboard && gbpDashboard.connectedGoogleConnections === 0 && (
        <Alert tone="info" title="Connect your Google Business Profile">
          <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
            <span>
              No Google account is linked to this workspace yet. Connect Google
              to import locations, profile details, and customer reviews.
            </span>
            <Link to="/locations">
              <Button size="sm">
                <Link2 className="h-3.5 w-3.5" />
                Connect Google Account
              </Button>
            </Link>
          </div>
        </Alert>
      )}

      {/* KPI Overview Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#646973]">
                Google Accounts
              </span>
              <Link2 className="h-4 w-4 text-[#646973]" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-[#17191E]">
              {connectedAccounts}
            </p>
            <p className="mt-1 text-[11px] text-[#646973]">
              {gbpDashboard?.connectedGoogleConnections ?? 0} OAuth link(s)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#646973]">
                Locations
              </span>
              <MapPin className="h-4 w-4 text-[#646973]" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-[#17191E]">
              {totalLocations}
            </p>
            <p className="mt-1 text-[11px] text-[#646973]">
              Synced GBP listings
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#646973]">
                Total Reviews
              </span>
              <MessageSquareText className="h-4 w-4 text-[#646973]" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-[#17191E]">
              {totalReviews}
            </p>
            <p className="mt-1 text-[11px] text-[#646973]">
              Stored in PostgreSQL
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#646973]">
                Average Rating
              </span>
              <Star className="h-4 w-4 text-[#D97706]" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-[#17191E]">
              {averageRating !== null ? averageRating.toFixed(1) : '—'}
            </p>
            <p className="mt-1 text-[11px] text-[#646973]">
              {averageRating !== null
                ? 'Across synced reviews'
                : 'No synced reviews yet'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#646973]">
                Unanswered Reviews
              </span>
              <MessageSquareText className="h-4 w-4 text-[#1D4ED8]" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-[#17191E]">
              {unansweredReviews}
            </p>
            <p className="mt-1 text-[11px] text-[#646973]">
              Awaiting business reply
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Grid: Rating Distribution Chart & Quick Actions */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Review Rating Distribution</CardTitle>
              <CardDescription>
                Real star-rating breakdown across synced Google Business Profile
                reviews.
              </CardDescription>
            </div>
            <Badge tone="info">PostgreSQL Live Query</Badge>
          </CardHeader>
          <CardContent>
            {totalReviews > 0 ? (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={ratingDistribution}
                    margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#EFECE6" />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: '#646973', fontSize: 11 }}
                      axisLine={{ stroke: '#E6E4DE' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: '#646973', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        borderColor: '#E6E4DE',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar
                      dataKey="reviews"
                      name="Reviews"
                      fill="#1D4ED8"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                icon={BarChart3}
                title="No review ratings synced yet"
                description="Connect a Google Business Profile account and sync your locations and reviews to view real rating analytics."
                action={
                  <Link to="/locations">
                    <Button size="sm" variant="outline">
                      Go to Locations
                    </Button>
                  </Link>
                }
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Quick Actions</CardTitle>
            <CardDescription>
              Navigate key workspace administration and GBP modules.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            <Link
              to="/locations"
              className="flex items-center justify-between rounded-lg border border-[#E6E4DE] bg-[#FAF9F6] px-3.5 py-2.5 text-xs font-medium text-[#17191E] transition-colors hover:bg-[#F2F0EB]"
            >
              <span className="flex items-center gap-2.5">
                <MapPin className="h-4 w-4 text-[#1D4ED8]" />
                Manage Google Accounts &amp; Locations
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#646973]" />
            </Link>
            <Link
              to="/reviews"
              className="flex items-center justify-between rounded-lg border border-[#E6E4DE] bg-[#FAF9F6] px-3.5 py-2.5 text-xs font-medium text-[#17191E] transition-colors hover:bg-[#F2F0EB]"
            >
              <span className="flex items-center gap-2.5">
                <MessageSquareText className="h-4 w-4 text-[#059669]" />
                Respond to Customer Reviews
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#646973]" />
            </Link>
            <Link
              to="/settings/team"
              className="flex items-center justify-between rounded-lg border border-[#E6E4DE] bg-[#FAF9F6] px-3.5 py-2.5 text-xs font-medium text-[#17191E] transition-colors hover:bg-[#F2F0EB]"
            >
              <span className="flex items-center gap-2.5">
                <Users className="h-4 w-4 text-[#4B5563]" />
                Manage Team Members ({details?._count.memberships ?? 0})
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#646973]" />
            </Link>
            <Link
              to="/subscription"
              className="flex items-center justify-between rounded-lg border border-[#E6E4DE] bg-[#FAF9F6] px-3.5 py-2.5 text-xs font-medium text-[#17191E] transition-colors hover:bg-[#F2F0EB]"
            >
              <span className="flex items-center gap-2.5">
                <CreditCard className="h-4 w-4 text-[#B45309]" />
                Review Plan &amp; Quota Usage
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#646973]" />
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Recent Reviews & Location-wise Statistics */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Recent Reviews</CardTitle>
              <CardDescription>
                Latest customer reviews synced from Google Business Profiles.
              </CardDescription>
            </div>
            <Link
              to="/reviews"
              className="text-xs font-medium text-[#1D4ED8] hover:underline"
            >
              View all
            </Link>
          </CardHeader>
          <CardContent>
            {recentReviews.length === 0 ? (
              <EmptyState
                icon={MessageSquareText}
                title="No synced reviews available"
                description="Once you connect a Google account and sync reviews for a location, recent reviews will appear here."
                action={
                  <Link to="/locations">
                    <Button variant="outline" size="sm">
                      Connect Google Account
                    </Button>
                  </Link>
                }
              />
            ) : (
              <div className="divide-y divide-[#EFECE6]">
                {recentReviews.map((rev) => (
                  <div key={rev.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[#17191E]">
                        {rev.reviewerName ?? 'Google User'} ·{' '}
                        <span className="font-normal text-[#646973]">
                          {rev.location?.name}
                        </span>
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Badge tone="warning">{rev.starRating}★</Badge>
                        <Badge tone={rev.publishedReply ? 'success' : 'neutral'}>
                          {rev.publishedReply ? 'Replied' : 'Unanswered'}
                        </Badge>
                      </div>
                    </div>
                    {rev.comment && (
                      <p className="mt-1 line-clamp-2 text-xs text-[#4B5563]">
                        {rev.comment}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Location Statistics</CardTitle>
              <CardDescription>
                Review volume, average rating, and last sync per location.
              </CardDescription>
            </div>
            <Link
              to="/locations"
              className="text-xs font-medium text-[#1D4ED8] hover:underline"
            >
              Manage
            </Link>
          </CardHeader>
          <CardContent>
            {locations.length === 0 ? (
              <EmptyState
                icon={MapPin}
                title="No locations synced"
                description="Connect your Google Business Profile account to retrieve your locations."
                action={
                  <Link to="/locations">
                    <Button variant="outline" size="sm">
                      Connect Google Account
                    </Button>
                  </Link>
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#EFECE6] text-[11px] uppercase tracking-wider text-[#646973]">
                      <th className="py-2 pr-3 font-semibold">Location</th>
                      <th className="py-2 pr-3 font-semibold">Rating</th>
                      <th className="py-2 font-semibold">Reviews</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFECE6]">
                    {locations.map((loc) => (
                      <tr key={loc.id}>
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-[#17191E]">
                            {loc.name}
                          </p>
                          <p className="text-[11px] text-[#646973]">
                            {loc.primaryCategory ?? 'Uncategorized'}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 text-[#374151]">
                          {loc.averageRating !== null
                            ? `${loc.averageRating.toFixed(1)}★`
                            : '—'}
                        </td>
                        <td className="py-2.5 text-[#374151]">
                          {loc._count.reviews}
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
    </div>
  );
}
