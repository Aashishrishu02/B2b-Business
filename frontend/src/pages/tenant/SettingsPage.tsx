import { useState, type FormEvent } from 'react';
import { History, MailCheck, ShieldAlert } from 'lucide-react';
import { authApi } from '../../api/auth.api';
import { extractApiError } from '../../api/errors';
import { organizationsApi } from '../../api/organizations.api';
import { usersApi } from '../../api/users.api';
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
import { Input } from '../../components/ui/Input';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { OrganizationType } from '../../types/api';

export function SettingsPage() {
  const { user, activeOrg, canManageOrg, refreshWorkspace, logout, logoutAll } =
    useAuth();
  const orgId = activeOrg?.organization.id ?? null;

  const [profileNameDraft, setProfileNameDraft] = useState<string | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyStatus, setVerifyStatus] = useState<{
    tone: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwErr, setPwErr] = useState<string | null>(null);

  const [orgDraft, setOrgDraft] = useState<{
    orgId: string;
    name: string;
    slug: string;
    type: OrganizationType;
  } | null>(null);
  const [orgSaving, setOrgSaving] = useState(false);
  const [orgMsg, setOrgMsg] = useState<string | null>(null);
  const [orgErr, setOrgErr] = useState<string | null>(null);

  const {
    data: auditData,
    loading: auditLoading,
    error: auditErr,
    reload: reloadAuditLogs,
  } = useAsyncQuery(
    async () => {
      if (!orgId || !canManageOrg) return [];
      const res = await organizationsApi.getAuditLogs(orgId, {
        page: 1,
        limit: 15,
      });
      return res.items;
    },
    [orgId, canManageOrg],
    { enabled: Boolean(orgId && canManageOrg) },
  );

  const profileName = profileNameDraft ?? user?.name ?? '';
  const orgName =
    orgDraft?.orgId === orgId
      ? orgDraft.name
      : (activeOrg?.organization.name ?? '');
  const orgSlug =
    orgDraft?.orgId === orgId
      ? orgDraft.slug
      : (activeOrg?.organization.slug ?? '');
  const orgType =
    orgDraft?.orgId === orgId
      ? orgDraft.type
      : (activeOrg?.organization.type ?? OrganizationType.BUSINESS);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileSaving(true);
    setProfileErr(null);
    setProfileMsg(null);
    try {
      await usersApi.updateMe({ name: profileName.trim() });
      await refreshWorkspace();
      setProfileNameDraft(null);
      setProfileMsg('Profile updated.');
    } catch (err) {
      setProfileErr(extractApiError(err).message);
    } finally {
      setProfileSaving(false);
    }
  };

  const handleRequestVerification = async () => {
    setVerifyLoading(true);
    setVerifyStatus(null);
    try {
      const res = await authApi.requestEmailVerification();
      setVerifyStatus({ tone: 'success', message: res.message });
    } catch (err) {
      const apiErr = extractApiError(err);
      setVerifyStatus({
        tone: apiErr.isServiceUnavailable ? 'warning' : 'error',
        message: apiErr.message,
      });
    } finally {
      setVerifyLoading(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwErr(null);
    if (newPassword.length < 10) {
      setPwErr('New password must be at least 10 characters.');
      return;
    }
    setPwSaving(true);
    try {
      await usersApi.changePassword({ currentPassword, newPassword });
      await logout();
    } catch (err) {
      setPwErr(extractApiError(err).message);
      setPwSaving(false);
    }
  };

  const handleSaveOrg = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    setOrgSaving(true);
    setOrgErr(null);
    setOrgMsg(null);
    try {
      await organizationsApi.updateOrganization(activeOrg.organization.id, {
        name: orgName.trim(),
        slug: orgSlug.trim().toLowerCase(),
        type: orgType,
      });
      await refreshWorkspace();
      setOrgDraft(null);
      setOrgMsg('Organization settings saved.');
      await reloadAuditLogs();
    } catch (err) {
      setOrgErr(extractApiError(err).message);
    } finally {
      setOrgSaving(false);
    }
  };

  const auditLogs = auditData ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
          Account &amp; Workspace Settings
        </h1>
        <p className="mt-0.5 text-xs text-[#6B7280]">
          Manage your user profile, password, organization identity, and audit
          trail.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>User Profile</CardTitle>
            <CardDescription>
              Personal identity across all organizations you belong to.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {profileErr && <Alert tone="error">{profileErr}</Alert>}
            {profileMsg && <Alert tone="success">{profileMsg}</Alert>}
            {verifyStatus && (
              <Alert tone={verifyStatus.tone}>{verifyStatus.message}</Alert>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] px-3.5 py-2.5">
              <div>
                <p className="text-xs font-medium text-[#17181C]">
                  {user?.email}
                </p>
                <p className="text-[11px] text-[#6B7280]">
                  Email verification status
                </p>
              </div>
              {user?.isEmailVerified ? (
                <Badge tone="success">Verified</Badge>
              ) : (
                <div className="flex items-center gap-2">
                  <Badge tone="warning">Unverified</Badge>
                  <Button
                    size="sm"
                    variant="secondary"
                    isLoading={verifyLoading}
                    onClick={() => void handleRequestVerification()}
                  >
                    <MailCheck className="h-3.5 w-3.5" />
                    Verify
                  </Button>
                </div>
              )}
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4">
              <Input
                id="settings-profile-name"
                label="Display name"
                value={profileName}
                onChange={(e) => setProfileNameDraft(e.target.value)}
                required
                minLength={2}
                maxLength={100}
              />
              <div className="flex justify-end">
                <Button type="submit" isLoading={profileSaving}>
                  Save profile
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Password &amp; Sessions</CardTitle>
            <CardDescription>
              Changing your password immediately revokes all active refresh
              sessions.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {pwErr && <Alert tone="error">{pwErr}</Alert>}

            <form onSubmit={handleChangePassword} className="space-y-4">
              <Input
                id="settings-current-pw"
                type="password"
                label="Current password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
              <Input
                id="settings-new-pw"
                type="password"
                label="New password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={10}
                maxLength={128}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void logoutAll()}
                >
                  Revoke all sessions
                </Button>
                <Button type="submit" isLoading={pwSaving}>
                  Change password
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      {activeOrg && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Organization Workspace</CardTitle>
              <CardDescription>
                Active role:{' '}
                <strong className="font-semibold text-[#17181C]">
                  {activeOrg.membership.role}
                </strong>{' '}
                · ID: {activeOrg.organization.id}
              </CardDescription>
            </div>
            <Badge
              tone={
                activeOrg.organization.status === 'ACTIVE'
                  ? 'success'
                  : 'warning'
              }
            >
              {activeOrg.organization.status}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            {orgErr && <Alert tone="error">{orgErr}</Alert>}
            {orgMsg && <Alert tone="success">{orgMsg}</Alert>}
            {!canManageOrg && (
              <Alert tone="info">
                Only organization <strong>OWNER</strong> or{' '}
                <strong>ADMIN</strong> members can edit organization settings.
              </Alert>
            )}

            <form
              onSubmit={handleSaveOrg}
              className="grid gap-4 md:grid-cols-2"
            >
              <Input
                id="org-settings-name"
                label="Organization name"
                value={orgName}
                onChange={(e) =>
                  setOrgDraft({
                    orgId: activeOrg.organization.id,
                    name: e.target.value,
                    slug: orgSlug,
                    type: orgType,
                  })
                }
                disabled={!canManageOrg}
                required
                minLength={2}
                maxLength={120}
              />
              <Input
                id="org-settings-slug"
                label="Workspace slug"
                value={orgSlug}
                onChange={(e) =>
                  setOrgDraft({
                    orgId: activeOrg.organization.id,
                    name: orgName,
                    slug: e.target.value,
                    type: orgType,
                  })
                }
                disabled={!canManageOrg}
                required
                pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
              />
              <div>
                <label
                  htmlFor="org-settings-type"
                  className="mb-1.5 block text-xs font-medium text-[#17181C]"
                >
                  Workspace type
                </label>
                <select
                  id="org-settings-type"
                  value={orgType}
                  onChange={(e) =>
                    setOrgDraft({
                      orgId: activeOrg.organization.id,
                      name: orgName,
                      slug: orgSlug,
                      type: e.target.value as OrganizationType,
                    })
                  }
                  disabled={!canManageOrg}
                  className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15 disabled:bg-[#F7F8FA] disabled:text-[#6B7280]"
                >
                  <option value={OrganizationType.BUSINESS}>
                    BUSINESS (Self-Service Owner)
                  </option>
                  <option value={OrganizationType.AGENCY}>
                    AGENCY (Multi-Client Management)
                  </option>
                </select>
              </div>
              {canManageOrg && (
                <div className="flex justify-end md:col-span-2">
                  <Button type="submit" isLoading={orgSaving}>
                    Update organization
                  </Button>
                </div>
              )}
            </form>
          </CardContent>
        </Card>
      )}

      {activeOrg && (
        <Card>
          <CardHeader>
            <CardTitle>Organization Audit Trail</CardTitle>
            <CardDescription>
              Security and governance events scoped to{' '}
              {activeOrg.organization.name} (OWNER &amp; ADMIN only).
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!canManageOrg ? (
              <EmptyState
                icon={ShieldAlert}
                title="Restricted to OWNER and ADMIN roles"
                description="Your current membership role does not have permission to view organization audit logs."
              />
            ) : auditErr ? (
              <Alert tone="error">{auditErr}</Alert>
            ) : auditLoading ? (
              <p className="text-xs text-[#6B7280]">Loading audit logs...</p>
            ) : auditLogs.length === 0 ? (
              <EmptyState
                icon={History}
                title="No audit events recorded"
                description="Organization changes, membership updates, and security events will appear here."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#ECEEF1] text-[11px] uppercase tracking-wider text-[#6B7280]">
                      <th className="py-2 pr-4 font-semibold">Action</th>
                      <th className="py-2 pr-4 font-semibold">Resource</th>
                      <th className="py-2 pr-4 font-semibold">Actor</th>
                      <th className="py-2 font-semibold">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEEF1]">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 pr-4 font-medium text-[#17181C]">
                          {log.action}
                        </td>
                        <td className="py-2.5 pr-4 text-[#4B5563]">
                          {log.resourceType}
                        </td>
                        <td className="py-2.5 pr-4 text-[#6B7280]">
                          {log.actorType}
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
      )}
    </div>
  );
}
