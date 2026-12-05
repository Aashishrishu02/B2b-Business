import { Activity, Building2, Layers, RefreshCw } from 'lucide-react';
import { healthApi } from '../../api/health.api';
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

export function PlatformDashboardPage() {
  const { data, loading, error, reload } = useAsyncQuery(async () => {
    const [health, orgsRes, plansRes, logsRes] = await Promise.all([
      healthApi.getHealth(),
      platformApiService.listOrganizations({ page: 1, limit: 1 }),
      platformApiService.listPlans(),
      platformApiService.listAuditLogs({ page: 1, limit: 12 }),
    ]);
    return {
      health,
      orgTotal: orgsRes.meta?.total ?? orgsRes.items.length,
      plansCount: plansRes.length,
      auditLogs: logsRes.items,
    };
  }, []);

  if (loading && !data) {
    return <LoadingState label="Loading platform telemetry..." />;
  }

  const health = data?.health ?? null;
  const orgTotal = data?.orgTotal ?? 0;
  const plansCount = data?.plansCount ?? 0;
  const auditLogs = data?.auditLogs ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17191E]">
            Platform Operations Overview
          </h1>
          <p className="mt-0.5 text-xs text-[#646973]">
            Infrastructure connectivity, customer count, plans, and recent
            platform audit events.
          </p>
        </div>

        <Button variant="outline" size="sm" onClick={() => void reload()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#646973]">
                Customer Organizations
              </span>
              <Building2 className="h-4 w-4 text-[#646973]" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-[#17191E]">
              {orgTotal}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#646973]">
                Configured Plans
              </span>
              <Layers className="h-4 w-4 text-[#646973]" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-[#17191E]">
              {plansCount}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#646973]">
                PostgreSQL
              </span>
              <Activity className="h-4 w-4 text-[#646973]" />
            </div>
            <div className="mt-2 flex items-center justify-between">
              <Badge
                tone={
                  health?.checks.postgres.status === 'up' ? 'success' : 'danger'
                }
              >
                {health?.checks.postgres.status ?? 'unknown'}
              </Badge>
              <span className="text-xs text-[#646973]">
                {health?.checks.postgres.latencyMs !== undefined
                  ? `${health.checks.postgres.latencyMs}ms`
                  : ''}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#646973]">
                Redis / BullMQ
              </span>
              <Activity className="h-4 w-4 text-[#646973]" />
            </div>
            <div className="mt-2 flex items-center justify-between">
              <Badge
                tone={
                  health?.checks.redis.status === 'up' ? 'success' : 'danger'
                }
              >
                {health?.checks.redis.status ?? 'unknown'}
              </Badge>
              <span className="text-xs text-[#646973]">
                {health?.checks.redis.latencyMs !== undefined
                  ? `${health.checks.redis.latencyMs}ms`
                  : ''}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent Platform Audit Logs</CardTitle>
          <CardDescription>
            System-wide activity recorded across tenant and platform actors.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {auditLogs.length === 0 ? (
            <EmptyState
              icon={Activity}
              title="No audit events yet"
              description="Audit events will appear as accounts, organizations, and plans are modified."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#EFECE6] text-[11px] uppercase tracking-wider text-[#646973]">
                    <th className="py-2 pr-4 font-semibold">Action</th>
                    <th className="py-2 pr-4 font-semibold">Actor</th>
                    <th className="py-2 pr-4 font-semibold">Resource</th>
                    <th className="py-2 font-semibold">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE6]">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 pr-4 font-medium text-[#17191E]">
                        {log.action}
                      </td>
                      <td className="py-2.5 pr-4 text-[#4B5563]">
                        {log.actorType}
                      </td>
                      <td className="py-2.5 pr-4 text-[#646973]">
                        {log.resourceType}
                      </td>
                      <td className="py-2.5 text-[#646973]">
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
