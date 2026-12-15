import { useState } from 'react';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Pencil,
  Plus,
  Power,
  Trash2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { extractApiError } from '../../api/errors';
import { platformApiService } from '../../api/platform.api';
import { BusinessFormModal } from '../../components/platform/BusinessFormModal';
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
import { Modal } from '../../components/ui/Modal';
import {
  PERMISSION_KEYS,
  hasPlatformPermission,
} from '../../constants/permissions';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import {
  OrganizationStatus,
  OrganizationType,
  type Organization,
  type PlatformOrganizationItem,
} from '../../types/api';

const statusTone: Record<
  OrganizationStatus,
  'success' | 'warning' | 'neutral'
> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  ARCHIVED: 'neutral',
};

export function PlatformOrganizationsPage() {
  const { admin, activeBusinessId, selectBusiness, refreshBusinesses } =
    usePlatformAuth();
  const navigate = useNavigate();
  const canCreate = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.BUSINESSES_CREATE,
  );
  const canEdit = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.BUSINESSES_EDIT,
  );
  const canDeactivate = hasPlatformPermission(
    admin,
    PERMISSION_KEYS.BUSINESSES_DEACTIVATE,
  );

  const canDelete = admin?.role === 'SUPER_ADMIN';

  const [deleteTarget, setDeleteTarget] =
    useState<PlatformOrganizationItem | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingBusiness, setEditingBusiness] = useState<Organization | null>(
    null,
  );
  const [confirmToggleBiz, setConfirmToggleBiz] =
    useState<PlatformOrganizationItem | null>(null);

  const { data, loading, error, reload } = useAsyncQuery(
    () =>
      platformApiService.listOrganizations({
        page,
        limit: 15,
        ...(statusFilter !== 'ALL'
          ? { status: statusFilter as OrganizationStatus }
          : {}),
        ...(typeFilter !== 'ALL'
          ? { type: typeFilter as OrganizationType }
          : {}),
        ...(appliedSearch ? { search: appliedSearch } : {}),
      }),
    [page, statusFilter, typeFilter, appliedSearch],
    { cacheKey: 'platform-orgs-list' },
  );

  const items = data?.items ?? [];
  const meta = data?.meta;

  const handleConfirmStatusToggle = async () => {
    if (!confirmToggleBiz) return;
    const nextStatus =
      confirmToggleBiz.status === OrganizationStatus.ACTIVE
        ? OrganizationStatus.SUSPENDED
        : OrganizationStatus.ACTIVE;

    setBusyId(confirmToggleBiz.id);
    setActionError(null);
    setActionSuccess(null);
    try {
      await platformApiService.updateOrganizationStatus(
        confirmToggleBiz.id,
        nextStatus,
      );
      setActionSuccess(
        `Updated "${confirmToggleBiz.name}" status to ${nextStatus}.`,
      );
      setConfirmToggleBiz(null);
      await Promise.all([reload(), refreshBusinesses()]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteBusiness = async () => {
    if (
      !canDelete ||
      !deleteTarget ||
      busyId ||
      deleteConfirmation !== deleteTarget.name
    ) return;

    setBusyId(deleteTarget.id);
    setActionError(null);
    setActionSuccess(null);

    try {
      await platformApiService.updateOrganizationStatus(
        deleteTarget.id,
        OrganizationStatus.ARCHIVED,
      );

      setActionSuccess(
        `Business "${deleteTarget.name}" removed from the platform.`,
      );
      setDeleteTarget(null);
      setDeleteConfirmation('');
      await Promise.all([reload(), refreshBusinesses()]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyId(null);
    }
  };

  const openBusinessDetails = (bizId: string) => {
    selectBusiness(bizId);
    navigate(`/businesses/${bizId}?tab=overview`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
            Businesses / Clients Directory
          </h1>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Onboard, inspect, switch into, and manage independent client
            businesses from one centralized console.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void reload()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          {canCreate && (
            <Button
              size="sm"
              onClick={() => {
                setModalMode('create');
                setEditingBusiness(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Business
            </Button>
          )}
        </div>
      </div>

      {(error || actionError) && (
        <Alert tone="error">{actionError ?? error}</Alert>
      )}
      {actionSuccess && <Alert tone="success">{actionSuccess}</Alert>}

      {/* Filters & Search */}
      <Card>
        <CardContent className="pt-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedSearch(searchInput.trim());
              setPage(1);
            }}
            className="flex flex-wrap items-center gap-2.5"
          >
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#9CA3AF]" />
              <input
                type="text"
                aria-label="Search businesses"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search by business name, slug, category, email, or city..."
                className="h-9 w-full rounded-lg border border-[#D1D5DB] bg-white pl-9 pr-3 text-xs text-[#17181C] placeholder:text-[#9CA3AF] focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
              />
            </div>

            <select
              aria-label="Filter businesses by type"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[#D1D5DB] bg-white px-2.5 text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
            >
              <option value="ALL">All types</option>
              <option value={OrganizationType.BUSINESS}>BUSINESS</option>
              <option value={OrganizationType.AGENCY}>AGENCY</option>
            </select>

            <select
              aria-label="Filter businesses by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[#D1D5DB] bg-white px-2.5 text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
            >
              <option value="ALL">All statuses</option>
              <option value={OrganizationStatus.ACTIVE}>ACTIVE</option>
              <option value={OrganizationStatus.SUSPENDED}>SUSPENDED</option>
              <option value={OrganizationStatus.ARCHIVED}>ARCHIVED</option>
            </select>

            <Button type="submit" variant="secondary" size="sm">
              Apply
            </Button>
            {(appliedSearch || statusFilter !== 'ALL' || typeFilter !== 'ALL') && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearchInput('');
                  setAppliedSearch('');
                  setStatusFilter('ALL');
                  setTypeFilter('ALL');
                  setPage(1);
                }}
              >
                Reset
              </Button>
            )}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Onboarded Businesses</CardTitle>
            <CardDescription>
              {meta ? `${meta.total} total business(es)` : 'Loaded businesses'}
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
          {loading && items.length === 0 ? (
            <LoadingState label="Loading businesses..." />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No businesses match the current filter"
              description="Adjust filters or onboard a new client business."
            />
          ) : (
            <>
              {/* Mobile stacked card layout (< md) */}
              <div className="space-y-3 md:hidden" data-testid="businesses-mobile-cards">
                {items.map((org) => {
                  const isSelected = org.id === activeBusinessId;
                  return (
                    <div
                      key={org.id}
                      className={`rounded-xl border p-3.5 text-xs ${
                        isSelected
                          ? 'border-[#5E6AD2]/40 bg-[#EEF0FF]/50'
                          : 'border-[#ECEEF1] bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => openBusinessDetails(org.id)}
                            className="truncate text-left text-sm font-semibold text-[#17181C] hover:text-[#5E6AD2] hover:underline"
                          >
                            {org.name}
                          </button>
                          <p className="mt-0.5 truncate text-[11px] text-[#6B7280]">
                            /{org.slug}
                            {org.city ? ` · ${org.city}` : ''}
                          </p>
                        </div>
                        <Badge tone={statusTone[org.status]}>{org.status}</Badge>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <Badge tone="neutral">{org.type}</Badge>
                        {org.category && (
                          <Badge tone="info">{org.category}</Badge>
                        )}
                      </div>

                      <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-lg bg-[#F7F8FA] p-2.5 text-[11px] text-[#4B5563]">
                        <div>
                          <span className="text-[#6B7280]">GBP:</span>{' '}
                          {org._count.locations} locs ·{' '}
                          {org._count.googleAccounts} accts
                        </div>
                        <div>
                          <span className="text-[#6B7280]">Reviews/Users:</span>{' '}
                          {org._count.reviews ?? 0} · {org._count.memberships}
                        </div>
                        <div className="col-span-2">
                          <span className="text-[#6B7280]">Plan:</span>{' '}
                          {org.activeSubscription?.plan
                            ? `${org.activeSubscription.plan.name} (${org.activeSubscription.status})`
                            : 'No active plan'}
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Button
                          variant={isSelected ? 'primary' : 'secondary'}
                          size="sm"
                          className="flex-1"
                          onClick={() => openBusinessDetails(org.id)}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          {isSelected ? 'Viewing' : 'Inspect'}
                        </Button>
                        {canEdit && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setModalMode('edit');
                              setEditingBusiness(org);
                              setModalOpen(true);
                            }}
                            aria-label={`Edit ${org.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {canDelete && org.status !== OrganizationStatus.ARCHIVED && (
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={Boolean(busyId)}
                            onClick={() => {
                              setDeleteConfirmation('');
                              setDeleteTarget(org);
                            }}
                            aria-label={`Delete ${org.name}`}
                            title="Delete business"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </Button>
                        )}
                        {canDeactivate && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busyId === org.id}
                            onClick={() => setConfirmToggleBiz(org)}
                            aria-label={
                              org.status === OrganizationStatus.ACTIVE
                                ? `Deactivate ${org.name}`
                                : `Activate ${org.name}`
                            }
                          >
                            <Power className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Tablet & Desktop table (>= md) */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#ECEEF1] text-[11px] uppercase tracking-wider text-[#6B7280]">
                      <th className="py-2.5 pr-4 font-semibold">Business</th>
                      <th className="py-2.5 pr-4 font-semibold">
                        Type & Category
                      </th>
                      <th className="py-2.5 pr-4 font-semibold">GBP Stats</th>
                      <th className="py-2.5 pr-4 font-semibold">Plan</th>
                      <th className="py-2.5 pr-4 font-semibold">Status</th>
                      <th className="py-2.5 text-right font-semibold">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEEF1]">
                    {items.map((org) => {
                      const isSelected = org.id === activeBusinessId;
                      return (
                        <tr
                          key={org.id}
                          className={isSelected ? 'bg-[#EEF0FF]/50' : ''}
                        >
                          <td className="py-3 pr-4">
                            <button
                              type="button"
                              onClick={() => openBusinessDetails(org.id)}
                              className="text-left font-semibold text-[#17181C] hover:text-[#5E6AD2] hover:underline"
                            >
                              {org.name}
                            </button>
                            <p className="text-[11px] text-[#6B7280]">
                              /{org.slug}
                              {org.city ? ` · ${org.city}` : ''}
                              {org.contactEmail ? ` · ${org.contactEmail}` : ''}
                            </p>
                          </td>
                          <td className="py-3 pr-4">
                            <Badge tone="neutral">{org.type}</Badge>
                            {org.category && (
                              <p className="mt-1 text-[11px] text-[#6B7280]">
                                {org.category}
                              </p>
                            )}
                          </td>
                          <td className="py-3 pr-4 text-[#374151]">
                            <p>
                              {org._count.locations} locs ·{' '}
                              {org._count.googleAccounts} GBP accts
                            </p>
                            <p className="text-[11px] text-[#6B7280]">
                              {org._count.reviews ?? 0} reviews ·{' '}
                              {org._count.memberships} users
                            </p>
                          </td>
                          <td className="py-3 pr-4">
                            {org.activeSubscription?.plan ? (
                              <div>
                                <p className="font-medium text-[#17181C]">
                                  {org.activeSubscription.plan.name}
                                </p>
                                <p className="text-[11px] text-[#6B7280]">
                                  {org.activeSubscription.status}
                                </p>
                              </div>
                            ) : (
                              <span className="text-[11px] text-[#9CA3AF]">
                                No active plan
                              </span>
                            )}
                          </td>
                          <td className="py-3 pr-4">
                            <Badge tone={statusTone[org.status]}>
                              {org.status}
                            </Badge>
                          </td>
                          <td className="py-3">
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <Button
                                variant={isSelected ? 'primary' : 'secondary'}
                                size="sm"
                                onClick={() => openBusinessDetails(org.id)}
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                {isSelected ? 'Viewing' : 'Inspect'}
                              </Button>

                              {canEdit && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => {
                                    setModalMode('edit');
                                    setEditingBusiness(org);
                                    setModalOpen(true);
                                  }}
                                  aria-label={`Edit ${org.name}`}
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </Button>
                              )}
                              {canDelete && org.status !== OrganizationStatus.ARCHIVED && (
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={Boolean(busyId)}
                            onClick={() => {
                              setDeleteConfirmation('');
                              setDeleteTarget(org);
                            }}
                            aria-label={`Delete ${org.name}`}
                            title="Delete business"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </Button>
                        )}
                        {canDeactivate && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={busyId === org.id}
                                  onClick={() => setConfirmToggleBiz(org)}
                                  aria-label={
                                    org.status === OrganizationStatus.ACTIVE
                                      ? `Deactivate ${org.name}`
                                      : `Activate ${org.name}`
                                  }
                                  title={
                                    org.status === OrganizationStatus.ACTIVE
                                      ? 'Suspend business'
                                      : 'Activate business'
                                  }
                                >
                                  <Power className="h-3.5 w-3.5" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!busyId) {
            setDeleteTarget(null);
            setDeleteConfirmation('');
          }
        }}
        title="Delete Business?"
        description={`Remove "${deleteTarget?.name ?? ''}" from this platform. The original Google Business Profile will remain unchanged.`}
      >
        <div className="space-y-4">
          <Alert tone="error">
            This business will be archived rather than permanently erased.
          </Alert>

          {actionError && <Alert tone="error">{actionError}</Alert>}

          <label className="block space-y-2 text-sm">
            <span>Type {deleteTarget?.name} to confirm</span>
            <input
              value={deleteConfirmation}
              onChange={(e) => setDeleteConfirmation(e.target.value)}
              disabled={Boolean(busyId)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2"
              placeholder="Business name"
            />
          </label>

          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={Boolean(busyId)}
              onClick={() => {
                setDeleteTarget(null);
                setDeleteConfirmation('');
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={
                !canDelete ||
                !deleteTarget ||
                deleteConfirmation !== deleteTarget.name ||
                Boolean(busyId)
              }
              isLoading={Boolean(busyId)}
              onClick={() => void handleDeleteBusiness()}
            >
              Delete Business
            </Button>
          </div>
        </div>
      </Modal>

      <BusinessFormModal
        open={modalOpen}
        mode={modalMode}
        initialBusiness={editingBusiness}
        onClose={() => setModalOpen(false)}
        onSaved={async (saved) => {
          setActionSuccess(
            modalMode === 'create'
              ? `Onboarded "${saved.name}" successfully.`
              : `Updated "${saved.name}" successfully.`,
          );
          await Promise.all([reload(), refreshBusinesses()]);
        }}
      />

      <Modal
        open={Boolean(confirmToggleBiz)}
        onClose={() => setConfirmToggleBiz(null)}
        title={
          confirmToggleBiz?.status === OrganizationStatus.ACTIVE
            ? 'Suspend Business Workspace?'
            : 'Activate Business Workspace?'
        }
        description={
          confirmToggleBiz?.status === OrganizationStatus.ACTIVE
            ? `Suspending "${confirmToggleBiz?.name}" blocks tenant member API access until reactivated.`
            : `Activating "${confirmToggleBiz?.name}" restores normal tenant access for its members.`
        }
      >
        <div className="flex items-center justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => setConfirmToggleBiz(null)}
          >
            Cancel
          </Button>
          <Button
            variant={
              confirmToggleBiz?.status === OrganizationStatus.ACTIVE
                ? 'danger'
                : 'primary'
            }
            isLoading={Boolean(confirmToggleBiz && busyId === confirmToggleBiz.id)}
            onClick={() => void handleConfirmStatusToggle()}
          >
            {confirmToggleBiz?.status === OrganizationStatus.ACTIVE
              ? 'Confirm Suspend'
              : 'Confirm Activate'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
