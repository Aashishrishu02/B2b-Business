import { useState } from 'react';
import { Activity, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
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
import { useAsyncQuery } from '../../hooks/useAsyncQuery';

export function PlatformActivityPage() {
  const [page, setPage] = useState(1);
  const [resourceFilter, setResourceFilter] = useState('');

  const { data, loading, error, reload } = useAsyncQuery(
    () =>
      platformApiService.listAuditLogs({
        page,
        limit: 25,
        ...(resourceFilter.trim()
          ? { resourceType: resourceFilter.trim() }
          : {}),
      }),
    [page, resourceFilter],
    { cacheKey: 'platform-activity-logs' },
  );

  const items = data?.items ?? [];
  const meta = data?.meta;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
            Platform Activity Logs
          </h1>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Immutable audit trail across platform operators, businesses, GBP
            connections, and subscriptions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Filter activity by resource type"
            value={resourceFilter}
            onChange={(e) => {
              setResourceFilter(e.target.value);
              setPage(1);
            }}
            className="h-8 rounded-lg border border-[#D1D5DB] bg-white px-2.5 text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
          >
            <option value="">All resource types</option>
            <option value="Organization">Organization</option>
            <option value="PlatformAdmin">PlatformAdmin</option>
            <option value="Plan">Plan</option>
            <option value="Subscription">Subscription</option>
            <option value="GoogleConnection">GoogleConnection</option>
            <option value="User">User</option>
          </select>
          <Button variant="secondary" size="sm" onClick={() => void reload()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Audit Stream</CardTitle>
            <CardDescription>
              {meta ? `${meta.total} event(s) recorded` : 'Loaded events'}
            </CardDescription>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              aria-label="Previous page"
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
              aria-label="Next page"
              disabled={!meta || page >= meta.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loading && items.length === 0 ? (
            <LoadingState label="Loading activity logs..." />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Activity}
              title="No activity logs found"
              description="Audit events will appear here as platform and tenant operations occur."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#ECEEF1] text-[11px] uppercase tracking-wider text-[#6B7280]">
                    <th className="py-2 pr-4 font-semibold">Action</th>
                    <th className="py-2 pr-4 font-semibold">Actor Type</th>
                    <th className="py-2 pr-4 font-semibold">Resource</th>
                    <th className="py-2 pr-4 font-semibold">IP</th>
                    <th className="py-2 font-semibold">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEEF1]">
                  {items.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 pr-4 font-medium text-[#17181C]">
                        {log.action}
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge tone="neutral">{log.actorType}</Badge>
                      </td>
                      <td className="py-2.5 pr-4 text-[#4B5563]">
                        {log.resourceType}
                        {log.resourceId ? ` · ${log.resourceId.slice(0, 8)}...` : ''}
                      </td>
                      <td className="py-2.5 pr-4 text-[#6B7280]">
                        {log.ipAddress ?? '—'}
                      </td>
                      <td className="py-2.5 text-[#6B7280]">
                        {new Date(log.createdAt).toLocaleString()}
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
  );
}
