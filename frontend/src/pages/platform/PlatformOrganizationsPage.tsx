import { useState } from 'react';
import { Building2, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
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
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { OrganizationStatus, PlatformRole } from '../../types/api';

const statusTone: Record<
  OrganizationStatus,
  'success' | 'warning' | 'neutral'
> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  ARCHIVED: 'neutral',
};

export function PlatformOrganizationsPage() {
  const { admin } = usePlatformAuth();
  const canEditStatus =
    admin?.role === PlatformRole.SUPER_ADMIN ||
    admin?.role === PlatformRole.PLATFORM_ADMIN;

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsyncQuery(
    () =>
      platformApiService.listOrganizations({
        page,
        limit: 20,
        ...(statusFilter !== 'ALL'
          ? { status: statusFilter as OrganizationStatus }
          : {}),
      }),
    [page, statusFilter],
  );

  const items = data?.items ?? [];
  const meta = data?.meta;

  const handleStatusChange = async (
    organizationId: string,
    status: OrganizationStatus,
  ) => {
    setBusyId(organizationId);
    setActionError(null);
    try {
      await platformApiService.updateOrganizationStatus(organizationId, status);
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17191E]">
            SaaS Customer Organizations
          </h1>
          <p className="mt-0.5 text-xs text-[#646973]">
            Inspect all customer workspaces and manage lifecycle statuses.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Filter organizations by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="h-8 rounded-lg border border-[#DCD8CF] bg-white px-2.5 text-xs text-[#17191E]"
          >
            <option value="ALL">All statuses</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="SUSPENDED">SUSPENDED</option>
            <option value="ARCHIVED">ARCHIVED</option>
          </select>
          <Button variant="outline" size="sm" onClick={() => void reload()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {(error || actionError) && (
        <Alert tone="error">{actionError ?? error}</Alert>
      )}

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Organizations Directory</CardTitle>
            <CardDescription>
              {meta ? `${meta.total} total workspace(s)` : 'Loaded workspaces'}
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
              Page {page} {meta ? `of ${Math.max(1, meta.totalPages)}` : ''}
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
          {loading && items.length === 0 ? (
            <LoadingState label="Loading organizations..." />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No organizations found"
              description="Customer workspaces will appear here once registered."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#EFECE6] text-[11px] uppercase tracking-wider text-[#646973]">
                    <th className="py-2.5 pr-4 font-semibold">Organization</th>
                    <th className="py-2.5 pr-4 font-semibold">Members</th>
                    <th className="py-2.5 pr-4 font-semibold">Locations</th>
                    <th className="py-2.5 pr-4 font-semibold">Status</th>
                    <th className="py-2.5 font-semibold">Update Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE6]">
                  {items.map((org) => (
                    <tr key={org.id}>
                      <td className="py-3 pr-4">
                        <p className="font-medium text-[#17191E]">{org.name}</p>
                        <p className="text-[11px] text-[#646973]">
                          {org.slug} · {org.id}
                        </p>
                      </td>
                      <td className="py-3 pr-4 text-[#374151]">
                        {org._count.memberships}
                      </td>
                      <td className="py-3 pr-4 text-[#374151]">
                        {org._count.locations}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge tone={statusTone[org.status]}>
                          {org.status}
                        </Badge>
                      </td>
                      <td className="py-3">
                        <select
                          aria-label={`Status for ${org.name}`}
                          value={org.status}
                          disabled={!canEditStatus || busyId === org.id}
                          onChange={(e) =>
                            void handleStatusChange(
                              org.id,
                              e.target.value as OrganizationStatus,
                            )
                          }
                          className="h-8 rounded-md border border-[#DCD8CF] bg-white px-2 text-xs text-[#17191E] disabled:bg-[#F7F6F2]"
                        >
                          <option value="ACTIVE">ACTIVE</option>
                          <option value="SUSPENDED">SUSPENDED</option>
                          <option value="ARCHIVED">ARCHIVED</option>
                        </select>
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
