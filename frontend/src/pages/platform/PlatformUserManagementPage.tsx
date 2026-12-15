import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Building2,
  Eye,
  EyeOff,
  History,
  KeyRound,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import { extractApiError } from '../../api/errors';
import { platformApiService } from '../../api/platform.api';
import { BusinessLocationSelector } from '../../components/platform/BusinessLocationSelector';
import { PermissionBuilderMatrix } from '../../components/platform/PermissionBuilderMatrix';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input } from '../../components/ui/Input';
import { LoadingState } from '../../components/ui/LoadingState';
import { Modal } from '../../components/ui/Modal';
import {
  PERMISSION_KEYS,
  hasPlatformPermission,
} from '../../constants/permissions';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { cn } from '../../lib/cn';
import {
  OrganizationRole,
  PlatformRole,
  type BusinessLocationAssignmentInput,
  type ManagedAccountKind,
  type ManagedUserDetail,
  type ManagedUserSummary,
  type PermissionCatalogResponse,
} from '../../types/api';

const BUSINESS_ROLE_OPTIONS: Array<{
  value: OrganizationRole;
  label: string;
  hint: string;
}> = [
  { value: OrganizationRole.ADMIN, label: 'Business Administrator', hint: 'Business administration within assigned scope' },
  {
    value: OrganizationRole.BUSINESS_MANAGER,
    label: 'Business Manager',
    hint: 'Locations, reviews, replies, AI, and team view across assigned businesses',
  },
  {
    value: OrganizationRole.BUSINESS_STAFF,
    label: 'Business Staff',
    hint: 'Review reading, AI draft generation, and operational support',
  },
  {
    value: OrganizationRole.BUSINESS_VIEWER,
    label: 'Business Viewer',
    hint: 'Read-only access to dashboards, locations, reviews, and analytics',
  },
];

function generateTemporaryPassword(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#%*';
  const all = letters + digits + symbols;
  const bytes = new Uint32Array(14);
  window.crypto.getRandomValues(bytes);
  const chars = [
    'ABCDEFGHJKLMNPQRSTUVWXYZ'[bytes[0] % 24],
    'abcdefghijkmnopqrstuvwxyz'[bytes[3] % 25],
    digits[bytes[1] % digits.length],
    symbols[bytes[2] % symbols.length],
  ];
  for (let i = 4; i < 14; i++) {
    chars.push(all[bytes[i] % all.length]);
  }
  return chars.join('');
}

function formatDateTime(value: string | null): string {
  if (!value) return 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function statusBadgeTone(
  status: string,
): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'ACTIVE') return 'success';
  if (status === 'SUSPENDED') return 'warning';
  if (status === 'DEACTIVATED') return 'danger';
  return 'neutral';
}

export function PlatformUserManagementPage() {
  const { admin, businesses } = usePlatformAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') === 'roles' ? 'roles' : 'users';
  const setActiveTab = (tab: 'users' | 'roles') => {
    setSearchParams(tab === 'roles' ? { tab: 'roles' } : {}, { replace: true });
  };
  const isSuperAdmin = admin?.role === PlatformRole.SUPER_ADMIN;
  const actorEffectivePermissions = useMemo(
    () => admin?.effectivePermissions ?? [],
    [admin?.effectivePermissions],
  );
  const canCreate =
    isSuperAdmin && hasPlatformPermission(admin, PERMISSION_KEYS.TEAM_CREATE);
  const canEdit =
    isSuperAdmin &&
    hasPlatformPermission(admin, PERMISSION_KEYS.TEAM_EDIT_PERMISSIONS);

  const [selectedRolePreset, setSelectedRolePreset] = useState<{
    kind: ManagedAccountKind;
    role: string;
  }>({ kind: 'PLATFORM_MANAGER', role: PlatformRole.PLATFORM_MANAGER });
  const [roleUserId, setRoleUserId] = useState<string>('');
  const [roleUserPerms, setRoleUserPerms] = useState<string[]>([]);
  const [roleSaving, setRoleSaving] = useState(false);

  const mutationPending = useRef(false);
  const [createBaseline, setCreateBaseline] = useState('');

  // Directory State
  const [catalog, setCatalog] = useState<PermissionCatalogResponse | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [accountKindFilter, setAccountKindFilter] = useState<
    'ALL' | ManagedAccountKind
  >('ALL');
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED'
  >('ALL');
  const [businessFilter, setBusinessFilter] = useState('');
  const [banner, setBanner] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  // Create Modal State
  const [createOpen, setCreateOpen] = useState(false);
  const [createKind, setCreateKind] =
    useState<ManagedAccountKind>('BUSINESS_USER');
  const [createStatus, setCreateStatus] = useState<'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED'>('ACTIVE');
  const [createName, setCreateName] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createTempPass, setCreateTempPass] = useState('');
  const [showCreateTempPass, setShowCreateTempPass] = useState(false);
  const [createRole, setCreateRole] = useState<string>(
    OrganizationRole.BUSINESS_VIEWER,
  );
  const [createBusinessIds, setCreateBusinessIds] = useState<string[]>([]);
  const [createAssignments, setCreateAssignments] = useState<BusinessLocationAssignmentInput[]>([]);
  const [createPermissions, setCreatePermissions] = useState<string[]>([]);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Inspect / Edit User Modal State
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<ManagedUserDetail | null>(
    null,
  );
  const [detailTab, setDetailTab] = useState<
    'access' | 'security' | 'history' | 'activity'
  >('access');

  // Edit Form State
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<string>('');
  const [editBusinessIds, setEditBusinessIds] = useState<string[]>([]);
  const [editAssignments, setEditAssignments] = useState<BusinessLocationAssignmentInput[]>([]);
  const [editPermissions, setEditPermissions] = useState<string[]>([]);
  const [editSaving, setEditSaving] = useState(false);

  // Security Actions inside Detail Modal
  const [resetTempPass, setResetTempPass] = useState('');
  const [showResetTempPass, setShowResetTempPass] = useState(false);
  const [securitySaving, setSecuritySaving] = useState(false);

  const {
    data: directoryData,
    loading,
    error,
    reload: loadDirectory,
  } = useAsyncQuery(async () => {
    const [catRes, usersRes] = await Promise.all([
      catalog
        ? Promise.resolve(catalog)
        : platformApiService.getPermissionCatalog(),
      platformApiService.listManagedUsers({
        page,
        limit: 15,
        search: search.trim() || undefined,
        accountKind: accountKindFilter,
        status: statusFilter,
        organizationId: businessFilter || undefined,
      }),
    ]);
    if (!catalog) {
      setCatalog(catRes);
    }
    return usersRes;
  }, [accountKindFilter, businessFilter, page, search, statusFilter], { cacheKey: 'platform-users-directory' });

  const users = directoryData?.items ?? [];
  const totalUsers = directoryData?.meta?.total ?? users.length;
  const totalPages = Math.max(1, directoryData?.meta?.totalPages ?? 1);

  const applyPresetToCreate = useCallback(
    (kind: ManagedAccountKind, role: string) => {
      if (!catalog) return;
      const base =
        kind === 'PLATFORM_MANAGER'
          ? catalog.presets.platform[role]
          : catalog.presets.business[role];
      const allowedSet = new Set(actorEffectivePermissions);
      const filtered = (base ?? []).filter(
        (key) => isSuperAdmin || allowedSet.has(key),
      );
      setCreatePermissions(filtered);
    },
    [actorEffectivePermissions, catalog, isSuperAdmin],
  );

  const openCreateModal = () => {
    const defaultRole = OrganizationRole.BUSINESS_VIEWER;
    setCreateKind('BUSINESS_USER');
    setCreateName('');
    setCreateStatus('ACTIVE');
    setCreateEmail('');
    const createTempPassword = generateTemporaryPassword();
    const initialAssignments: BusinessLocationAssignmentInput[] = businesses[0] ? [{ organizationId: businesses[0].id, locationAccessMode: 'ALL_LOCATIONS', locationIds: [] }] : [];
    const initialPermissions = (catalog?.presets.business[defaultRole] ?? []).filter((key) => isSuperAdmin || actorEffectivePermissions.includes(key));
    setCreateTempPass(createTempPassword);
    setShowCreateTempPass(true);
    setCreateRole(defaultRole);
    setCreateBusinessIds(businesses[0] ? [businesses[0].id] : []);
    setCreateAssignments(businesses[0] ? [{ organizationId: businesses[0].id, locationAccessMode: 'ALL_LOCATIONS', locationIds: [] }] : []);
    setCreateError(null);
    applyPresetToCreate('BUSINESS_USER', defaultRole);
    setCreateBaseline(JSON.stringify(['', '', createTempPassword, 'BUSINESS_USER', defaultRole, 'ACTIVE', initialAssignments, initialPermissions]));
    setCreateOpen(true);
  };

  const handleCreateKindChange = (kind: ManagedAccountKind) => {
    setCreateKind(kind);
    const nextRole =
      kind === 'PLATFORM_MANAGER'
        ? PlatformRole.PLATFORM_MANAGER
        : OrganizationRole.BUSINESS_VIEWER;
    setCreateRole(nextRole);
    applyPresetToCreate(kind, nextRole);
  };

  const handleCreateRoleChange = (role: string) => {
    setCreateRole(role);
    applyPresetToCreate(createKind, role);
  };

  const editDirty = Boolean(activeDetail && (editName !== activeDetail.user.name || editRole !== (activeDetail.user.role === 'UNASSIGNED' ? OrganizationRole.BUSINESS_VIEWER : activeDetail.user.role) || JSON.stringify([...editPermissions].sort()) !== JSON.stringify([...activeDetail.effectivePermissions].sort()) || JSON.stringify(editAssignments) !== JSON.stringify(activeDetail.assignedBusinesses.map((b) => ({ organizationId: b.id, locationAccessMode: b.locationAccessMode ?? 'ALL_LOCATIONS', locationIds: (b.assignedLocations ?? []).map((l) => l.id) })))));
  const createDirty = createOpen && JSON.stringify([createName, createEmail, createTempPass, createKind, createRole, createStatus, createAssignments, createPermissions]) !== createBaseline;
  useEffect(() => {
    if (!createDirty && !(detailOpen && editDirty)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    const guardNavigation = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (link && link.getAttribute('href') !== window.location.pathname && !window.confirm('Discard unsaved changes and leave this page?')) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener('click', guardNavigation, true);
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', guardNavigation, true); };
  }, [createDirty, detailOpen, editDirty]);
  const closeCreate = () => { if (mutationPending.current) return; if (!createDirty || window.confirm('Discard unsaved user changes?')) { setCreateTempPass(''); setCreateOpen(false); } };
  const closeDetail = () => { if (mutationPending.current) return; if (!editDirty || window.confirm('Discard unsaved access changes?')) { setResetTempPass(''); setDetailOpen(false); } };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (mutationPending.current) return;
    setCreateError(null);

    if (createKind === 'BUSINESS_USER' && createBusinessIds.length === 0) {
      setCreateError(
        'Please assign at least one business for a Business User account.',
      );
      return;
    }

    mutationPending.current = true;
    setCreateSubmitting(true);
    try {
      await platformApiService.createManagedUser({
        name: createName.trim(),
        status: createStatus,
        email: createEmail.trim(),
        temporaryPassword: createTempPass,
        accountKind: createKind,
        role: createRole as OrganizationRole | PlatformRole,
        assignedBusinessIds: createBusinessIds,
        businessAssignments: createKind === 'BUSINESS_USER' ? createAssignments : undefined,
        selectedPermissions: createPermissions,
      });
      // Immediately scrub plaintext temp password from component state
      setCreateTempPass('');
      setShowCreateTempPass(false);
      setCreateOpen(false);
      setBanner({
        tone: 'success',
        text: `User account ${createEmail.trim()} created with temporary password enforcement.`,
      });
      await loadDirectory();
    } catch (err) {
      setCreateError(extractApiError(err).message);
    } finally {
      mutationPending.current = false;
      setCreateSubmitting(false);
    }
  };

  const openInspectModal = async (
    row: ManagedUserSummary,
    initialTab: 'access' | 'security' | 'history' | 'activity' = 'access',
  ) => {
    setDetailTab(initialTab);
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError(null);
    setResetTempPass('');
    setShowResetTempPass(false);
    try {
      const detail = await platformApiService.getManagedUserDetails(
        row.accountKind,
        row.id,
      );
      setActiveDetail(detail);
      setEditName(detail.user.name);
      setEditRole(
        detail.user.role === 'UNASSIGNED'
          ? OrganizationRole.BUSINESS_VIEWER
          : detail.user.role,
      );
      setEditBusinessIds(detail.assignedBusinesses.map((b) => b.id));
      setEditPermissions(detail.effectivePermissions);
      setEditAssignments(detail.assignedBusinesses.map((b) => ({ organizationId: b.id, locationAccessMode: b.locationAccessMode ?? 'ALL_LOCATIONS', locationIds: (b.assignedLocations ?? []).map((l) => l.id) })));
    } catch (err) {
      setDetailError(extractApiError(err).message);
      setActiveDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleEditRoleChange = (nextRole: string) => {
    setEditRole(nextRole);
    if (!catalog || !activeDetail) return;
    const base =
      activeDetail.accountKind === 'PLATFORM_MANAGER'
        ? catalog.presets.platform[nextRole]
        : catalog.presets.business[nextRole];
    const allowedSet = new Set(actorEffectivePermissions);
    setEditPermissions(
      (base ?? []).filter((key) => isSuperAdmin || allowedSet.has(key)),
    );
  };

  const handleSaveUserAccess = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDetail || mutationPending.current) return;
    const removesPermissions = activeDetail.effectivePermissions.some((key) => !editPermissions.includes(key));
    const removesAssignments = activeDetail.assignedBusinesses.some((business) => {
      const next = editAssignments.find((item) => item.organizationId === business.id);
      if (!next) return true;
      if (business.locationAccessMode !== 'SELECTED_LOCATIONS') return next.locationAccessMode === 'SELECTED_LOCATIONS';
      return next.locationAccessMode === 'SELECTED_LOCATIONS' && (business.assignedLocations ?? []).some((location) => !next.locationIds.includes(location.id));
    });
    if ((removesPermissions || removesAssignments) && !window.confirm('Remove the selected business, location or permission access and invalidate active sessions?')) return;
    mutationPending.current = true;
    setDetailError(null);
    setEditSaving(true);
    try {
      const updated = await platformApiService.updateManagedUser(
        activeDetail.accountKind,
        activeDetail.user.id,
        {
          name: editName.trim(),
          role:
            activeDetail.accountKind === 'PLATFORM_MANAGER'
              ? PlatformRole.PLATFORM_MANAGER
              : (editRole as OrganizationRole),
          assignedBusinessIds: editBusinessIds,
          businessAssignments: activeDetail.accountKind === 'BUSINESS_USER' ? editAssignments : undefined,
          selectedPermissions: editPermissions,
        },
      );
      setActiveDetail(updated);
      setEditName(updated.user.name);
      setEditRole(updated.user.role === 'UNASSIGNED' ? OrganizationRole.BUSINESS_VIEWER : updated.user.role);
      setEditBusinessIds(updated.assignedBusinesses.map((business) => business.id));
      setEditAssignments(updated.assignedBusinesses.map((business) => ({ organizationId: business.id, locationAccessMode: business.locationAccessMode ?? 'ALL_LOCATIONS', locationIds: (business.assignedLocations ?? []).map((location) => location.id) })));
      setEditPermissions(updated.effectivePermissions);
      setBanner({
        tone: 'success',
        text: `Updated access and permissions for ${updated.user.email}.`,
      });
      await loadDirectory();
    } catch (err) {
      setDetailError(extractApiError(err).message);
    } finally {
      mutationPending.current = false;
      setEditSaving(false);
    }
  };

  const handleToggleSuspend = async (target: {
    id: string;
    accountKind: ManagedAccountKind;
    email: string;
    status: string;
    deactivate?: boolean;
  }) => {
    if (mutationPending.current) return;
    const nextStatus = target.deactivate ? 'DEACTIVATED' : target.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    if (!window.confirm(`${nextStatus === 'ACTIVE' ? 'Reactivate' : nextStatus === 'DEACTIVATED' ? 'Deactivate and invalidate sessions for' : 'Suspend and invalidate sessions for'} ${target.email}?`)) return;
    setBanner(null);
    setDetailError(null);
    mutationPending.current = true;
    setSecuritySaving(true);
    try {
      const updated = await platformApiService.updateManagedUser(
        target.accountKind,
        target.id,
        { status: nextStatus },
      );
      if (activeDetail?.user.id === target.id) {
        setActiveDetail(updated);
      }
      setBanner({
        tone: 'success',
        text:
          nextStatus !== 'ACTIVE'
            ? `${nextStatus === 'DEACTIVATED' ? 'Deactivated' : 'Suspended'} ${target.email} and revoked active sessions.`
            : `Reactivated ${target.email}.`,
      });
      await loadDirectory();
    } catch (err) {
      const msg = extractApiError(err).message;
      setDetailError(msg);
      setBanner({ tone: 'error', text: msg });
    } finally {
      mutationPending.current = false;
      setSecuritySaving(false);
    }
  };

  const handleResetTempPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDetail || !resetTempPass || mutationPending.current) return;
    if (!window.confirm('Reset password and invalidate all active sessions?')) return;
    setDetailError(null);
    mutationPending.current = true;
    setSecuritySaving(true);
    try {
      const updated = await platformApiService.updateManagedUser(
        activeDetail.accountKind,
        activeDetail.user.id,
        { temporaryPassword: resetTempPass },
      );
      setResetTempPass('');
      setShowResetTempPass(false);
      setActiveDetail(updated);
      setBanner({
        tone: 'success',
        text: `Password updated for ${updated.user.email}. All active sessions were revoked.`,
      });
      await loadDirectory();
    } catch (err) {
      setDetailError(extractApiError(err).message);
    } finally {
      mutationPending.current = false;
      setSecuritySaving(false);
    }
  };

  const handleRevokeAccess = async (opts: {
    organizationId?: string;
    revokeAll?: boolean;
  }) => {
    if (!activeDetail || mutationPending.current) return;
    if (!window.confirm('Revoke the selected access and invalidate active sessions?')) return;
    setDetailError(null);
    mutationPending.current = true;
    setSecuritySaving(true);
    try {
      await platformApiService.revokeManagedUserAccess(
        activeDetail.accountKind,
        activeDetail.user.id,
        opts,
      );
      const refreshed = await platformApiService.getManagedUserDetails(
        activeDetail.accountKind,
        activeDetail.user.id,
      );
      setActiveDetail(refreshed);
      setEditBusinessIds(refreshed.assignedBusinesses.map((b) => b.id));
      setEditAssignments(refreshed.assignedBusinesses.map((b) => ({ organizationId: b.id, locationAccessMode: b.locationAccessMode ?? 'ALL_LOCATIONS', locationIds: (b.assignedLocations ?? []).map((l) => l.id) })));
      setEditPermissions(refreshed.effectivePermissions);
      setEditRole(refreshed.user.role === 'UNASSIGNED' ? OrganizationRole.BUSINESS_VIEWER : refreshed.user.role);
      setEditName(refreshed.user.name);
      setBanner({
        tone: 'success',
        text: opts.revokeAll
          ? `Revoked all access and active sessions for ${refreshed.user.email}.`
          : `Removed business assignment for ${refreshed.user.email}.`,
      });
      await loadDirectory();
    } catch (err) {
      setDetailError(extractApiError(err).message);
    } finally {
      mutationPending.current = false;
      setSecuritySaving(false);
    }
  };

  const pendingPasswordCount = users.filter((u) => u.mustChangePassword).length;
  const activeCount = users.filter((u) => u.status === 'ACTIVE').length;
  const suspendedCount = users.filter((u) => u.status === 'SUSPENDED').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#5E6AD2]">
            Settings · User & Access Management
          </p>
          <h1 className="mt-0.5 text-xl font-semibold text-[#17181C] sm:text-2xl">
            Users, Roles & Custom Permissions
          </h1>
          <p className="mt-1 text-sm text-[#6B7280]">
            Provision accounts with temporary passwords, assign one or multiple
            businesses, and tailor granular permissions across 14 modules.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadDirectory()}
            disabled={loading}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          {canCreate && (
            <Button size="md" onClick={openCreateModal}>
              <UserPlus className="h-4 w-4" />
              Create User
            </Button>
          )}
        </div>
      </div>

      {banner && (
        <Alert tone={banner.tone}>
          <div className="flex items-center justify-between gap-2">
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs underline opacity-80 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        </Alert>
      )}

      {/* Internal Workspace Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E7EB] pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
            activeTab === 'users'
              ? 'bg-[#5E6AD2] text-white'
              : 'border border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F5F6F8]'
          }`}
        >
          Users ({totalUsers})
        </button>
        {(canEdit || hasPlatformPermission(admin, PERMISSION_KEYS.TEAM_VIEW)) && (
          <button
            type="button"
            onClick={() => setActiveTab('roles')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'roles'
                ? 'bg-[#5E6AD2] text-white'
                : 'border border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F5F6F8]'
            }`}
          >
            Roles and Permissions
          </button>
        )}
      </div>

      {activeTab === 'roles' && catalog && (
        <div className="space-y-5">
          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="p-4 lg:col-span-4 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-[#17181C]">
                  System & Business Roles
                </h2>
                <p className="text-xs text-[#6B7280]">
                  Select a role to inspect its default module and action permissions.
                </p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Platform Roles
                </p>
                {Object.entries(catalog.presets.platform).map(([roleKey, keys]) => {
                  const selected =
                    selectedRolePreset.kind === 'PLATFORM_MANAGER' &&
                    selectedRolePreset.role === roleKey;
                  return (
                    <button
                      key={`plat-${roleKey}`}
                      type="button"
                      onClick={() => {
                        setRoleUserId('');
                        setSelectedRolePreset({ kind: 'PLATFORM_MANAGER', role: roleKey });
                      }}
                      className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#5E6AD2] bg-[#EEF0FF] text-[#3E48A8]'
                          : 'border-[#ECEEF1] bg-white text-[#17181C] hover:bg-[#F7F8FA]'
                      }`}
                    >
                      <span className="font-medium">{roleKey.replaceAll('_', ' ')}</span>
                      <Badge tone="neutral">{keys.length} perms</Badge>
                    </button>
                  );
                })}
              </div>
              <div className="space-y-1.5 pt-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Business Roles
                </p>
                {Object.entries(catalog.presets.business).map(([roleKey, keys]) => {
                  const selected =
                    selectedRolePreset.kind === 'BUSINESS_USER' &&
                    selectedRolePreset.role === roleKey;
                  return (
                    <button
                      key={`biz-${roleKey}`}
                      type="button"
                      onClick={() => {
                        setRoleUserId('');
                        setSelectedRolePreset({ kind: 'BUSINESS_USER', role: roleKey });
                      }}
                      className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#5E6AD2] bg-[#EEF0FF] text-[#3E48A8]'
                          : 'border-[#ECEEF1] bg-white text-[#17181C] hover:bg-[#F7F8FA]'
                      }`}
                    >
                      <span className="font-medium">{roleKey.replaceAll('_', ' ')}</span>
                      <Badge tone="neutral">{keys.length} perms</Badge>
                    </button>
                  );
                })}
              </div>
            </Card>

            <Card className="p-4 lg:col-span-8 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEEF1] pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#17181C]">
                    {roleUserId
                      ? `Editing Permissions: ${users.find((u) => u.id === roleUserId)?.name ?? 'User'}`
                      : `Role Blueprint: ${selectedRolePreset.role.replaceAll('_', ' ')}`}
                  </h2>
                  <p className="text-xs text-[#6B7280]">
                    {roleUserId
                      ? 'Toggle module or action permissions and save to apply immediately.'
                      : 'Select a user below to customize and save individual permissions.'}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Select user to assign permissions"
                      value={roleUserId}
                      onChange={async (e) => {
                        const uid = e.target.value;
                        setRoleUserId(uid);
                        if (!uid) return;
                        const u = users.find((x) => x.id === uid);
                        if (!u) return;
                        try {
                          const detail = await platformApiService.getManagedUserDetails(u.accountKind, uid);
                          setRoleUserPerms(detail.effectivePermissions ?? []);
                        } catch (err) {
                          setBanner({ tone: 'error', text: extractApiError(err).message });
                        }
                      }}
                      className="h-8 rounded-lg border border-[#D1D5DB] bg-white px-2.5 text-xs text-[#17181C]"
                    >
                      <option value="">Inspecting Role Preset (Select user to edit...)</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.role.replaceAll('_', ' ')})
                        </option>
                      ))}
                    </select>
                    {roleUserId && (
                      <Button
                        size="sm"
                        disabled={roleSaving}
                        isLoading={roleSaving}
                        onClick={async () => {
                          const u = users.find((x) => x.id === roleUserId);
                          if (!u) return;
                          setRoleSaving(true);
                          try {
                            await platformApiService.updateManagedUser(u.accountKind, u.id, {
                              selectedPermissions: roleUserPerms,
                            });
                            setBanner({
                              tone: 'success',
                              text: `Saved permissions for ${u.name}.`,
                            });
                            await loadDirectory();
                          } catch (err) {
                            setBanner({ tone: 'error', text: extractApiError(err).message });
                          } finally {
                            setRoleSaving(false);
                          }
                        }}
                      >
                        Save Permissions
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {(() => {
                const targetUser = users.find((u) => u.id === roleUserId);
                const activeKind = targetUser ? targetUser.accountKind : selectedRolePreset.kind;
                const activeRole = targetUser ? targetUser.role : selectedRolePreset.role;
                const activePerms = targetUser
                  ? roleUserPerms
                  : (activeKind === 'PLATFORM_MANAGER'
                      ? catalog.presets.platform[activeRole]
                      : catalog.presets.business[activeRole]) ?? [];
                return (
                  <PermissionBuilderMatrix
                    catalog={catalog}
                    accountKind={activeKind}
                    presetRole={activeRole}
                    selectedPermissions={activePerms}
                    onChange={(next) => {
                      if (targetUser) setRoleUserPerms(next);
                    }}
                    actorIsSuperAdmin={Boolean(isSuperAdmin)}
                    actorEffectivePermissions={actorEffectivePermissions}
                    disabled={!targetUser || !canEdit}
                  />
                );
              })()}
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'users' && (
        <>
      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs font-medium text-[#6B7280]">Total Accounts</p>
          <p className="mt-1 text-2xl font-semibold text-[#17181C]">
            {totalUsers}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-[#6B7280]">Active on Page</p>
          <p className="mt-1 text-2xl font-semibold text-[#5E6AD2]">
            {activeCount}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-[#6B7280]">
            Pending Password Set
          </p>
          <p className="mt-1 text-2xl font-semibold text-[#B45309]">
            {pendingPasswordCount}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-[#6B7280]">Suspended</p>
          <p className="mt-1 text-2xl font-semibold text-[#DC2626]">
            {suspendedCount}
          </p>
        </Card>
      </div>

      {/* Filters Toolbar */}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8B919D]" />
            <input
              type="search"
              placeholder="Search name or email..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="h-9 w-full rounded-lg border border-[#DEDAD2] bg-white pr-3 pl-9 text-sm text-[#17181C] placeholder:text-[#9CA3AF] focus:border-[#5E6AD2] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by account kind"
            value={accountKindFilter}
            onChange={(e) => {
              setAccountKindFilter(
                e.target.value as 'ALL' | ManagedAccountKind,
              );
              setPage(1);
            }}
            className="h-9 rounded-lg border border-[#DEDAD2] bg-white px-3 text-sm text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
          >
            <option value="ALL">All Account Types</option>
            <option value="BUSINESS_USER">Business Users</option>
            {isSuperAdmin && (
              <option value="PLATFORM_MANAGER">Platform Managers</option>
            )}
          </select>

          <select
            aria-label="Filter by access status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(
                e.target.value as
                  | 'ALL'
                  | 'ACTIVE'
                  | 'SUSPENDED'
                  | 'DEACTIVATED',
              );
              setPage(1);
            }}
            className="h-9 rounded-lg border border-[#DEDAD2] bg-white px-3 text-sm text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="DEACTIVATED">Deactivated</option>
          </select>

          <select
            aria-label="Filter by assigned business"
            value={businessFilter}
            onChange={(e) => {
              setBusinessFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-lg border border-[#DEDAD2] bg-white px-3 text-sm text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
          >
            <option value="">All Assigned Businesses</option>
            {businesses.map((biz) => (
              <option key={biz.id} value={biz.id}>
                {biz.name}
              </option>
            ))}
          </select>
        </div>
      </Card>

      <div className="flex justify-end">
        <Button variant="secondary" size="sm" onClick={() => { setSearch(''); setAccountKindFilter('ALL'); setStatusFilter('ALL'); setBusinessFilter(''); setPage(1); }}>Reset filters</Button>
      </div>

      {/* Users Directory */}
      {loading ? (
        <div role="status" aria-label="Loading managed users and permission grants" className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-4">{Array.from({ length: 5 }, (_, i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-[#F1EFE9]" />)}</div>
      ) : error ? (
        <Alert tone="error">{error}</Alert>
      ) : users.length === 0 ? (
        <Card>
          <EmptyState
            icon={Shield}
            title="No user accounts match these filters"
            description="Provision a business user or platform manager using a temporary password and tailored permissions."
            action={
              canCreate ? (
                <Button size="sm" onClick={openCreateModal}>
                  <UserPlus className="h-3.5 w-3.5" />
                  Create First User
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          {/* Desktop Table */}
          <Card className="hidden overflow-hidden p-0 lg:block">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#ECEEF1] bg-[#FAFBFC] text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Role & Scope</th>
                    <th className="px-4 py-3">Businesses</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Last Login</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEEF1]">
                  {users.map((row) => {
                    const isSelf = row.id === admin?.id;
                    const allowMutate =
                      canEdit &&
                      !isSelf &&
                      (isSuperAdmin || row.accountKind === 'BUSINESS_USER');
                    return (
                      <tr
                        key={`${row.accountKind}-${row.id}`}
                        className="hover:bg-[#FAFBFC]/70"
                      >
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#17181C]">
                            {row.name}
                          </div>
                          <div className="text-xs text-[#6B7280]">
                            {row.email}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              tone={
                                row.accountKind === 'PLATFORM_MANAGER'
                                  ? 'info'
                                  : 'neutral'
                              }
                            >
                              {row.role}
                            </Badge>
                            <span className="text-[11px] text-[#6B7280]">
                              {row.effectivePermissionsCount} perms
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5 text-xs text-[#17181C]">
                            <Building2 className="h-3.5 w-3.5 text-[#6B7280]" />
                            <span>
                              {row.assignedBusinessesCount} business
                              {row.assignedBusinessesCount === 1 ? '' : 'es'}
                            </span>
                          </div>
                          {row.assignedBusinesses.length > 0 && (
                            <p className="mt-0.5 max-w-[200px] truncate text-[11px] text-[#6B7280]">
                              {row.assignedBusinesses
                                .map((b) => `${b.name} (${b.locationAccessMode === 'SELECTED_LOCATIONS' ? `${b.assignedLocationsCount ?? 0} locations` : 'all locations'})`)
                                .join(', ')}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge tone={statusBadgeTone(row.status)}>
                              {row.status}
                            </Badge>
                            {row.mustChangePassword && (
                              <Badge tone="warning">Temp Password</Badge>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-[#6B7280]">
                          {formatDateTime(row.lastLoginAt)}
                        </td>
                        <td className="px-4 py-3 text-xs text-[#6B7280]">
                          {formatShortDate(row.createdAt)}
                          {row.updatedAt && <div>Updated {formatDateTime(row.updatedAt)}</div>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                void openInspectModal(row, 'access')
                              }
                            >
                              {allowMutate ? 'Edit Access' : 'Inspect'}
                            </Button>
                            {allowMutate && (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={securitySaving}
                                onClick={() => void handleToggleSuspend(row)}
                                title={
                                  row.status === 'ACTIVE'
                                    ? 'Suspend access'
                                    : 'Reactivate access'
                                }
                              >
                                {row.status === 'ACTIVE' ? (
                                  <UserX className="h-3.5 w-3.5 text-[#DC2626]" />
                                ) : (
                                  <UserCheck className="h-3.5 w-3.5 text-[#5E6AD2]" />
                                )}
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
          </Card>

          {/* Mobile / Tablet Cards */}
          <div className="grid grid-cols-1 gap-3 lg:hidden">
            {users.map((row) => {
              const isSelf = row.id === admin?.id;
              const allowMutate =
                canEdit &&
                !isSelf &&
                (isSuperAdmin || row.accountKind === 'BUSINESS_USER');
              return (
                <Card
                  key={`${row.accountKind}-${row.id}`}
                  className="space-y-3 p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[#17181C]">
                        {row.name}
                      </p>
                      <p className="truncate text-xs text-[#6B7280]">
                        {row.email}
                      </p>
                    </div>
                    <Badge tone={statusBadgeTone(row.status)}>
                      {row.status}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      tone={
                        row.accountKind === 'PLATFORM_MANAGER'
                          ? 'info'
                          : 'neutral'
                      }
                    >
                      {row.role}
                    </Badge>
                    <Badge tone="neutral">
                      {row.assignedBusinessesCount} biz
                    </Badge>
                    <Badge tone="neutral">
                      {row.effectivePermissionsCount} perms
                    </Badge>
                    {row.mustChangePassword && (
                      <Badge tone="warning">Temp Password</Badge>
                    )}
                  </div>

                  <div className="flex items-center justify-between border-t border-[#ECEEF1] pt-2.5 text-xs text-[#6B7280]">
                    <span>Last login: {formatDateTime(row.lastLoginAt)}</span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void openInspectModal(row, 'access')}
                      >
                        {allowMutate ? 'Edit Access' : 'Inspect'}
                      </Button>
                      {allowMutate && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={securitySaving}
                          onClick={() => void handleToggleSuspend(row)}
                        >
                          {row.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-[#6B7280]">
              <span>
                Page {page} of {totalPages} ({totalUsers} total)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}
        </>
      )}

      {/* Create User Modal */}
      <Modal
        open={createOpen}
        onClose={closeCreate}
        size="xl"
        title="Create User & Assign Permissions"
        description="Accounts receive a hashed temporary password and must set a permanent password on first login. SUPER_ADMIN cannot be assigned here."
      >
        <form onSubmit={handleCreateSubmit} className="space-y-5">
          {createError && <Alert tone="error">{createError}</Alert>}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="create-user-name"
              label="Full name"
              placeholder="Priya Sharma"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              required
            />
            <Input
              id="create-user-email"
              type="email"
              label="Work email"
              placeholder="priya@abcrestaurant.com"
              value={createEmail}
              onChange={(e) => setCreateEmail(e.target.value)}
              required
            />
          </div>

          {/* Assigned Password + Account Type */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="create-temp-password"
                className="mb-1.5 block text-xs font-medium text-[#374151]"
              >
                Assigned password
              </label>
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <input
                    id="create-temp-password"
                    type={showCreateTempPass ? 'text' : 'password'}
                    value={createTempPass}
                    onChange={(e) => setCreateTempPass(e.target.value)}
                    minLength={10}
                    required
                    className="h-9 w-full rounded-lg border border-[#DEDAD2] bg-white pr-9 pl-3 font-mono text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreateTempPass((s) => !s)}
                    className="absolute top-2.5 right-2.5 text-[#6B7280] hover:text-[#17181C]"
                    aria-label="Toggle password visibility"
                  >
                    {showCreateTempPass ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  onClick={() => {
                    setCreateTempPass(generateTemporaryPassword());
                    setShowCreateTempPass(true);
                  }}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Generate
                </Button>
              </div>
              <p className="mt-1 text-[11px] text-[#6B7280]">
                Copy now if needed — passwords are hashed and never shown again
                after save. Remains valid until reset by Super Admin.
              </p>
            </div>

            <div className="space-y-3">
              {isSuperAdmin && (
                <div>
                  <span className="mb-1.5 block text-xs font-medium text-[#374151]">
                    Portal Scope
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ['BUSINESS_USER', 'Business User'],
                        ['PLATFORM_MANAGER', 'Platform Manager'],
                      ] as const
                    ).map(([kindVal, label]) => (
                      <button
                        key={kindVal}
                        type="button"
                        onClick={() => handleCreateKindChange(kindVal)}
                        className={cn(
                          'h-9 rounded-lg border px-3 text-xs font-medium transition-colors',
                          createKind === kindVal
                            ? 'border-[#5E6AD2] bg-[#EEF0FF] text-[#5E6AD2]'
                            : 'border-[#DEDAD2] bg-white text-[#4B5563] hover:bg-[#F7F8FA]',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="create-role-preset"
                  className="mb-1.5 block text-xs font-medium text-[#374151]"
                >
                  Role Preset
                </label>
                {createKind === 'PLATFORM_MANAGER' ? (
                  <div className="rounded-lg border border-[#DEDAD2] bg-[#FAFBFC] px-3 py-2 text-xs font-medium text-[#17181C]">
                    PLATFORM_MANAGER (Scoped Operator)
                  </div>
                ) : (
                  <select
                    id="create-role-preset"
                    value={createRole}
                    onChange={(e) => handleCreateRoleChange(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#DEDAD2] bg-white px-3 text-sm text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
                  >
                    {BUSINESS_ROLE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          </div>

          <BusinessLocationSelector accountKind={createKind} businesses={businesses} value={createAssignments} onChange={(next) => { setCreateAssignments(next); setCreateBusinessIds(next.map((a) => a.organizationId)); }} />

          <label className="text-sm">Account status <select aria-label="Account status" value={createStatus} onChange={(e) => setCreateStatus(e.target.value as typeof createStatus)}><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option><option value="DEACTIVATED">Deactivated</option></select></label>
          {/* Custom Permission Builder */}
          {catalog && (
            <PermissionBuilderMatrix
              catalog={catalog}
              accountKind={createKind}
              presetRole={createRole}
              onSelectTemplate={(t) => { setCreateRole(t.defaultRole); setCreatePermissions(t.permissions.filter((k) => isSuperAdmin || actorEffectivePermissions.includes(k))); }}
              selectedPermissions={createPermissions}
              onChange={setCreatePermissions}
              actorIsSuperAdmin={Boolean(isSuperAdmin)}
              actorEffectivePermissions={actorEffectivePermissions}
            />
          )}

          {/* Footer Summary */}
          <div className="flex flex-col gap-3 border-t border-[#ECEEF1] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-[#6B7280]">
              Ready to provision <strong>{createEmail || 'new user'}</strong> as{' '}
              <strong>{createRole}</strong> across{' '}
              <strong>{createBusinessIds.length}</strong> business(es) with{' '}
              <strong>{createPermissions.length}</strong> permission(s).
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={closeCreate}
              >
                Cancel
              </Button>
              <Button type="submit" isLoading={createSubmitting}>
                <UserPlus className="h-4 w-4" />
                Provision Account
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Inspect & Edit Access Modal */}
      <Modal
        open={detailOpen}
        onClose={closeDetail}
        size="xl"
        title={
          activeDetail
            ? `${activeDetail.user.name} · ${activeDetail.user.role}`
            : 'Inspect & Edit User Access'
        }
        description={
          activeDetail
            ? `${activeDetail.user.email} · ${activeDetail.assignedBusinesses.length} business(es) · ${activeDetail.effectivePermissions.length} active permissions`
            : undefined
        }
      >
        {detailLoading ? (
          <LoadingState label="Loading account permissions and audit history..." />
        ) : !activeDetail ? (
          <Alert tone="error">{detailError ?? 'Unable to load account.'}</Alert>
        ) : (
          <div className="space-y-4">
            {detailError && <Alert tone="error">{detailError}</Alert>}

            {/* Sub-tabs */}
            <div className="flex flex-wrap gap-1 border-b border-[#ECEEF1] pb-2">
              {(
                [
                  ['access', 'Access & Permissions', Shield],
                  ['security', 'Businesses & Security', KeyRound],
                  ['history', 'Permission History', History],
                  ['activity', 'User Activity', ShieldAlert],
                ] as const
              ).map(([tabKey, label, TabIcon]) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setDetailTab(tabKey)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                    detailTab === tabKey
                      ? 'bg-[#5E6AD2] text-white'
                      : 'text-[#4B5563] hover:bg-[#F3F1EC]',
                  )}
                >
                  <TabIcon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>

            {detailTab === 'access' && (
              <form onSubmit={handleSaveUserAccess} className="space-y-4">
                {(() => {
                  const canMutateTarget =
                    canEdit &&
                    activeDetail.user.id !== admin?.id &&
                    (isSuperAdmin ||
                      activeDetail.accountKind === 'BUSINESS_USER');
                  return (
                    <>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input
                          id="edit-user-name"
                          label="Full name"
                          value={editName}
                          disabled={!canMutateTarget}
                          onChange={(e) => setEditName(e.target.value)}
                          required
                        />

                        <div>
                          <label
                            htmlFor="edit-user-role"
                            className="mb-1.5 block text-xs font-medium text-[#374151]"
                          >
                            Role Preset
                          </label>
                          {activeDetail.accountKind === 'PLATFORM_MANAGER' ? (
                            <div className="flex h-9 items-center rounded-lg border border-[#DEDAD2] bg-[#FAFBFC] px-3 text-xs font-medium text-[#17181C]">
                              PLATFORM_MANAGER
                            </div>
                          ) : (
                            <select
                              id="edit-user-role"
                              value={editRole}
                              disabled={!canMutateTarget}
                              onChange={(e) =>
                                handleEditRoleChange(e.target.value)
                              }
                              className="h-9 w-full rounded-lg border border-[#DEDAD2] bg-white px-3 text-sm text-[#17181C] focus:border-[#5E6AD2] focus:outline-none disabled:bg-[#F9F8F5]"
                            >
                              {BUSINESS_ROLE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>

                      <BusinessLocationSelector accountKind={activeDetail.accountKind} businesses={businesses} value={editAssignments} disabled={!canMutateTarget} onChange={(next) => { setEditAssignments(next); setEditBusinessIds(next.map((a) => a.organizationId)); }} />
                      {catalog && (
                        <PermissionBuilderMatrix
                          catalog={catalog}
                          accountKind={activeDetail.accountKind}
                          presetRole={editRole}
                          onSelectTemplate={(t) => { setEditRole(t.defaultRole); setEditPermissions(t.permissions.filter((k) => isSuperAdmin || actorEffectivePermissions.includes(k))); }}
                          selectedPermissions={editPermissions}
                          onChange={setEditPermissions}
                          actorIsSuperAdmin={Boolean(isSuperAdmin)}
                          actorEffectivePermissions={actorEffectivePermissions}
                          disabled={!canMutateTarget}
                        />
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEEF1] pt-3">
                        <div className="text-xs text-[#6B7280]">
                          Status:{' '}
                          <Badge tone={statusBadgeTone(activeDetail.user.status)}>
                            {activeDetail.user.status}
                          </Badge>{' '}
                          · Last login:{' '}
                          {formatDateTime(activeDetail.user.lastLoginAt)}
                        </div>
                        {canMutateTarget && (
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant={
                                activeDetail.user.status === 'ACTIVE'
                                  ? 'secondary'
                                  : 'secondary'
                              }
                              disabled={securitySaving}
                              onClick={() =>
                                void handleToggleSuspend({
                                  id: activeDetail.user.id,
                                  accountKind: activeDetail.accountKind,
                                  email: activeDetail.user.email,
                                  status: activeDetail.user.status,
                                })
                              }
                            >
                              {activeDetail.user.status === 'ACTIVE'
                                ? 'Suspend User'
                                : 'Reactivate User'}
                            </Button>
                            {activeDetail.user.status !== 'DEACTIVATED' && <Button type="button" variant="secondary" disabled={securitySaving || editSaving} onClick={() => void handleToggleSuspend({ id: activeDetail.user.id, accountKind: activeDetail.accountKind, email: activeDetail.user.email, status: activeDetail.user.status, deactivate: true })}>Deactivate User</Button>}
                            <Button type="submit" isLoading={editSaving} disabled={securitySaving}>
                              Save Access Changes
                            </Button>
                          </div>
                        )}
                      </div>
                    </>
                  );
                })()}
              </form>
            )}

            {detailTab === 'security' && (
              <div className="space-y-5">
                {/* Reset Password */}
                <Card className="space-y-3 p-4">
                  <h3 className="text-sm font-semibold text-[#17181C]">
                    Reset User Password
                  </h3>
                  <p className="text-xs text-[#6B7280]">
                    Assigning a new password immediately invalidates all active
                    sessions and remains valid until you change it again.
                  </p>
                  <form
                    onSubmit={handleResetTempPassword}
                    className="flex flex-col gap-2 sm:flex-row sm:items-center"
                  >
                    <div className="relative flex-1">
                      <input
                        type={showResetTempPass ? 'text' : 'password'}
                        placeholder="Enter new password (10+ chars)"
                        value={resetTempPass}
                        onChange={(e) => setResetTempPass(e.target.value)}
                        minLength={10}
                        required
                        className="h-9 w-full rounded-lg border border-[#DEDAD2] bg-white pr-9 pl-3 font-mono text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowResetTempPass((s) => !s)}
                        className="absolute top-2.5 right-2.5 text-[#6B7280]"
                        aria-label="Toggle temp password visibility"
                      >
                        {showResetTempPass ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={() => {
                        setResetTempPass(generateTemporaryPassword());
                        setShowResetTempPass(true);
                      }}
                    >
                      Generate
                    </Button>
                    <Button
                      type="submit"
                      isLoading={securitySaving}
                      disabled={!canEdit}
                    >
                      Reset Password
                    </Button>
                  </form>
                </Card>

                {/* Assigned Business Access Revocation */}
                <Card className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[#17181C]">
                        Business Access Revocation
                      </h3>
                      <p className="text-xs text-[#6B7280]">
                        Remove individual business memberships or revoke all
                        access and active sessions immediately.
                      </p>
                    </div>
                    {canEdit && (
                      <Button
                        variant="danger"
                        size="sm"
                        isLoading={securitySaving}
                        onClick={() => void handleRevokeAccess({ revokeAll: true })}
                      >
                        Revoke All Access
                      </Button>
                    )}
                  </div>

                  {activeDetail.assignedBusinesses.length === 0 ? (
                    <p className="text-xs text-[#6B7280]">
                      No active business assignments on this account.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#ECEEF1] rounded-lg border border-[#E5E7EB]">
                      {activeDetail.assignedBusinesses.map((biz) => (
                        <div
                          key={biz.id}
                          className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-medium text-[#17181C]">
                              {biz.name}
                            </p>
                            <p className="text-[#6B7280]">
                              {biz.role ?? 'PLATFORM_MANAGER'} · {biz.status}
                            </p>
                          </div>
                          {canEdit && (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={securitySaving}
                              onClick={() =>
                                void handleRevokeAccess({
                                  organizationId: biz.id,
                                })
                              }
                            >
                              Revoke Business
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            )}

            {detailTab === 'history' && (
              <div className="space-y-2.5">
                {activeDetail.permissionHistory.length === 0 ? (
                  <EmptyState
                    icon={History}
                    title="No permission changes logged yet"
                    description="Role presets and individual permission overrides are audited automatically."
                  />
                ) : (
                  activeDetail.permissionHistory.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#17181C]">
                          {item.summary ?? `${item.previousRole ?? ''} → ${item.newRole ?? ''}`}
                        </span>
                        <span className="text-[#6B7280]">
                          {formatDateTime(item.createdAt)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {item.addedPermissions.map((perm) => (
                          <Badge key={`add-${perm}`} tone="success">
                            +{perm}
                          </Badge>
                        ))}
                        {item.removedPermissions.map((perm) => (
                          <Badge key={`rem-${perm}`} tone="danger">
                            -{perm}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {detailTab === 'activity' && (
              <div className="space-y-2">
                {activeDetail.recentActivity.length === 0 ? (
                  <EmptyState
                    icon={ShieldAlert}
                    title="No security activity yet"
                    description="Sign-ins, password resets, and access changes will appear here."
                  />
                ) : (
                  activeDetail.recentActivity.map((log) => (
                    <div
                      key={log.id}
                      className="flex flex-col justify-between gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs sm:flex-row sm:items-center"
                    >
                      <div>
                        <span className="font-semibold text-[#17181C]">
                          {log.action}
                        </span>{' '}
                        <span className="text-[#6B7280]">
                          ({log.resourceType})
                        </span>
                      </div>
                      <span className="text-[#6B7280]">
                        {formatDateTime(log.createdAt)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
