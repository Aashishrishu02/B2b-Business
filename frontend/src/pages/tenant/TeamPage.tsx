import { useState, type FormEvent } from 'react';
import { ShieldAlert, Trash2, UserPlus, Users } from 'lucide-react';
import { extractApiError } from '../../api/errors';
import { organizationsApi } from '../../api/organizations.api';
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
import { Input, Select } from '../../components/ui/Input';
import { LoadingState } from '../../components/ui/LoadingState';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import {
  MembershipStatus,
  OrganizationRole,
  type OrganizationMember,
} from '../../types/api';

const allRoles: OrganizationRole[] = [
  OrganizationRole.OWNER,
  OrganizationRole.ADMIN,
  OrganizationRole.MANAGER,
  OrganizationRole.STAFF,
  OrganizationRole.VIEWER,
];

const statusTone: Record<
  MembershipStatus,
  'success' | 'info' | 'warning' | 'danger'
> = {
  ACTIVE: 'success',
  INVITED: 'info',
  SUSPENDED: 'warning',
  REVOKED: 'danger',
};

export function TeamPage() {
  const { activeOrg, user, canManageOrg, canManageTeam } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;
  const isOwner = activeOrg?.membership.role === OrganizationRole.OWNER;

  const {
    data,
    loading,
    error,
    reload: loadMembers,
  } = useAsyncQuery<OrganizationMember[]>(
    async () => {
      if (!orgId || !canManageTeam) return [];
      return organizationsApi.listMemberships(orgId);
    },
    [orgId, canManageTeam],
    { enabled: Boolean(orgId && canManageTeam) },
  );

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<OrganizationRole>(
    OrganizationRole.STAFF,
  );
  const [inviting, setInviting] = useState(false);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);

  const members = data ?? [];

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    setInviting(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await organizationsApi.inviteMember(orgId, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      setInviteEmail('');
      setActionSuccess(
        'Invitation created. The user can accept it from their workspace banner.',
      );
      await loadMembers();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setInviting(false);
    }
  };

  const handleRoleChange = async (
    membershipId: string,
    role: OrganizationRole,
  ) => {
    if (!orgId) return;
    setBusyMemberId(membershipId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await organizationsApi.updateMembership(orgId, membershipId, { role });
      setActionSuccess('Member role updated.');
      await loadMembers();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleStatusToggle = async (member: OrganizationMember) => {
    if (!orgId) return;
    const nextStatus =
      member.status === MembershipStatus.ACTIVE
        ? MembershipStatus.SUSPENDED
        : MembershipStatus.ACTIVE;

    setBusyMemberId(member.id);
    setActionError(null);
    setActionSuccess(null);
    try {
      await organizationsApi.updateMembership(orgId, member.id, {
        status: nextStatus,
      });
      setActionSuccess(`Membership status updated to ${nextStatus}.`);
      await loadMembers();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleRevoke = async (membershipId: string) => {
    if (!orgId) return;
    setBusyMemberId(membershipId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await organizationsApi.removeMembership(orgId, membershipId);
      setActionSuccess('Membership revoked.');
      await loadMembers();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyMemberId(null);
    }
  };

  if (!canManageTeam) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
          Team &amp; Permissions
        </h1>
        <EmptyState
          icon={ShieldAlert}
          badge={`Role: ${activeOrg?.membership.role ?? 'UNKNOWN'}`}
          title="Insufficient permissions to manage team"
          description="Viewing and managing organization memberships requires OWNER, ADMIN, or MANAGER role."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
          Team &amp; Role Access
        </h1>
        <p className="mt-0.5 text-xs text-[#6B7280]">
          Invite existing platform users into {activeOrg?.organization.name} and
          enforce organization-scoped permissions.
        </p>
      </div>

      {error && <Alert tone="error">{error}</Alert>}
      {actionError && <Alert tone="error">{actionError}</Alert>}
      {actionSuccess && <Alert tone="success">{actionSuccess}</Alert>}

      {canManageOrg && (
        <Card>
          <CardHeader>
            <CardTitle>Invite Team Member</CardTitle>
            <CardDescription>
              Invited users must accept the pending invitation before gaining
              active workspace access.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleInvite}
              className="grid items-end gap-3 sm:grid-cols-4"
            >
              <div className="sm:col-span-2">
                <Input
                  id="invite-email"
                  type="email"
                  label="Registered user email"
                  placeholder="colleague@company.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  required
                />
              </div>
              <Select
                id="invite-role"
                label="Organization role"
                value={inviteRole}
                onChange={(e) =>
                  setInviteRole(e.target.value as OrganizationRole)
                }
              >
                {allRoles
                  .filter((role) => isOwner || role !== OrganizationRole.OWNER)
                  .map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
              </Select>
              <Button type="submit" isLoading={inviting}>
                <UserPlus className="h-4 w-4" />
                Send Invite
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Organization Memberships</CardTitle>
          <CardDescription>
            {members.length} total membership record
            {members.length === 1 ? '' : 's'}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState label="Loading team members..." />
          ) : members.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No members found"
              description="Invite colleagues to collaborate on this workspace."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#ECEEF1] text-[11px] uppercase tracking-wider text-[#6B7280]">
                    <th className="py-2.5 pr-4 font-semibold">Member</th>
                    <th className="py-2.5 pr-4 font-semibold">Role</th>
                    <th className="py-2.5 pr-4 font-semibold">Status</th>
                    <th className="py-2.5 pr-4 font-semibold">Joined</th>
                    {canManageOrg && (
                      <th className="py-2.5 text-right font-semibold">
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEEF1]">
                  {members.map((member) => {
                    const isSelf = member.userId === user?.id;
                    const isMemberOwner =
                      member.role === OrganizationRole.OWNER;
                    const canEditTarget =
                      canManageOrg && (!isMemberOwner || isOwner);

                    return (
                      <tr key={member.id}>
                        <td className="py-3 pr-4">
                          <p className="font-medium text-[#17181C]">
                            {member.user.name}{' '}
                            {isSelf && (
                              <span className="text-[11px] text-[#6B7280]">
                                (you)
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            {member.user.email}
                          </p>
                        </td>
                        <td className="py-3 pr-4">
                          {canEditTarget &&
                          member.status !== MembershipStatus.REVOKED ? (
                            <select
                              aria-label={`Role for ${member.user.email}`}
                              value={member.role}
                              disabled={busyMemberId === member.id}
                              onChange={(e) =>
                                void handleRoleChange(
                                  member.id,
                                  e.target.value as OrganizationRole,
                                )
                              }
                              className="h-8 rounded-md border border-[#D1D5DB] bg-white px-2 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
                            >
                              {allRoles
                                .filter(
                                  (r) => isOwner || r !== OrganizationRole.OWNER,
                                )
                                .map((r) => (
                                  <option key={r} value={r}>
                                    {r}
                                  </option>
                                ))}
                            </select>
                          ) : (
                            <Badge tone="neutral">{member.role}</Badge>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge tone={statusTone[member.status]}>
                            {member.status}
                          </Badge>
                        </td>
                        <td className="py-3 pr-4 text-[#6B7280]">
                          {member.joinedAt
                            ? new Date(member.joinedAt).toLocaleDateString()
                            : 'Pending'}
                        </td>
                        {canManageOrg && (
                          <td className="py-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              {canEditTarget &&
                                (member.status === MembershipStatus.ACTIVE ||
                                  member.status ===
                                    MembershipStatus.SUSPENDED) && (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={busyMemberId === member.id}
                                    onClick={() =>
                                      void handleStatusToggle(member)
                                    }
                                  >
                                    {member.status === MembershipStatus.ACTIVE
                                      ? 'Suspend'
                                      : 'Reactivate'}
                                  </Button>
                                )}
                              {canEditTarget &&
                                member.status !== MembershipStatus.REVOKED && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={busyMemberId === member.id}
                                    onClick={() => void handleRevoke(member.id)}
                                    title="Revoke membership"
                                  >
                                    <Trash2 className="h-3.5 w-3.5 text-[#DC2626]" />
                                  </Button>
                                )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
