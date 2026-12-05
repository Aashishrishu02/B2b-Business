import { useState, type FormEvent } from 'react';
import {
  Briefcase,
  CheckCircle2,
  KeyRound,
  Link2Off,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { agencyApi } from '../../api/agency.api';
import { extractApiError } from '../../api/errors';
import { googleApi } from '../../api/google.api';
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
import { Input } from '../../components/ui/Input';
import { LoadingState } from '../../components/ui/LoadingState';
import { useAuth } from '../../contexts/auth-context';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import {
  AgencyClientStatus,
  ClientAccessRole,
  OrganizationType,
  type OrganizationMember,
} from '../../types/api';

const clientStatusTone: Record<
  AgencyClientStatus,
  'success' | 'info' | 'warning' | 'danger'
> = {
  ACTIVE: 'success',
  INVITED: 'info',
  OFFBOARDING: 'warning',
  DISCONNECTED: 'danger',
};

export function ClientsPage() {
  const { activeOrg, canManageOrg, refreshWorkspace } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;
  const isAgency = activeOrg?.organization.type === OrganizationType.AGENCY;

  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [clientName, setClientName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [creatingClient, setCreatingClient] = useState(false);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<ClientAccessRole>(
    ClientAccessRole.CLIENT_OWNER,
  );
  const [inviting, setInviting] = useState(false);
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);

  const [acceptToken, setAcceptToken] = useState('');
  const [accepting, setAccepting] = useState(false);

  const [assignLocationId, setAssignLocationId] = useState('');
  const [assignMembershipId, setAssignMembershipId] = useState('');
  const [assignClientId, setAssignClientId] = useState('');
  const [permSync, setPermSync] = useState(true);
  const [permDraft, setPermDraft] = useState(true);
  const [permPublish, setPermPublish] = useState(false);
  const [assigning, setAssigning] = useState(false);

  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsyncQuery(
    async () => {
      if (!orgId) return null;
      const [clients, assignments, locations, pendingInvites, members] =
        await Promise.all([
          agencyApi.listClients(orgId),
          agencyApi.listLocationAssignments(orgId),
          googleApi.listLocations(orgId),
          agencyApi.listPendingClientInvitations(),
          canManageOrg
            ? organizationsApi.listMemberships(orgId)
            : Promise.resolve([] as OrganizationMember[]),
        ]);
      return { clients, assignments, locations, pendingInvites, members };
    },
    [orgId, canManageOrg],
    { enabled: Boolean(orgId) },
  );

  const { data: selectedClient, reload: reloadClient } = useAsyncQuery(
    async () => {
      if (!orgId || !selectedClientId) return null;
      return agencyApi.getClientDetails(orgId, selectedClientId);
    },
    [orgId, selectedClientId],
    { enabled: Boolean(orgId && selectedClientId) },
  );

  if (loading && !data) {
    return <LoadingState label="Loading agency clients and location access..." />;
  }

  const clients = data?.clients ?? [];
  const assignments = data?.assignments ?? [];
  const locations = data?.locations ?? [];
  const pendingInvites = data?.pendingInvites ?? [];
  const members = data?.members ?? [];

  const handleCreateClient = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    setCreatingClient(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const created = await agencyApi.createClient(orgId, {
        name: clientName.trim(),
        ...(contactName.trim() ? { contactName: contactName.trim() } : {}),
        ...(contactEmail.trim()
          ? { contactEmail: contactEmail.trim().toLowerCase() }
          : {}),
      });
      setClientName('');
      setContactName('');
      setContactEmail('');
      setSelectedClientId(created.id);
      setActionSuccess(`Created agency client "${created.name}".`);
      await reload();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setCreatingClient(false);
    }
  };

  const handleSendInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId || !selectedClientId) return;
    setInviting(true);
    setActionError(null);
    setActionSuccess(null);
    setGeneratedToken(null);
    try {
      const res = await agencyApi.createInvitation(orgId, selectedClientId, {
        email: inviteEmail.trim().toLowerCase(),
        clientRole: inviteRole,
      });
      setInviteEmail('');
      setGeneratedToken(res.inviteToken);
      setActionSuccess(`Invitation created for ${res.invitation.email}.`);
      await reloadClient();
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setInviting(false);
    }
  };

  const handleAcceptToken = async (e: FormEvent) => {
    e.preventDefault();
    if (!acceptToken.trim()) return;
    setAccepting(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await agencyApi.acceptClientInvitation(acceptToken.trim());
      setAcceptToken('');
      setActionSuccess('Client invitation accepted and access activated.');
      await Promise.all([refreshWorkspace(), reload()]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setAccepting(false);
    }
  };

  const handleAssignLocation = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId || !assignLocationId || (!assignMembershipId && !assignClientId)) {
      setActionError(
        'Select a location and either a team member or an agency client.',
      );
      return;
    }
    setAssigning(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await agencyApi.assignLocation(orgId, {
        locationId: assignLocationId,
        ...(assignMembershipId ? { membershipId: assignMembershipId } : {}),
        ...(assignClientId ? { agencyClientId: assignClientId } : {}),
        canView: true,
        canSync: permSync,
        canDraftReply: permDraft,
        canPublishReply: permPublish,
      });
      setActionSuccess('Location access assignment saved.');
      await Promise.all([reload(), reloadClient()]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setAssigning(false);
    }
  };

  const handleDisconnectClient = async (clientId: string) => {
    if (!orgId) return;
    setDisconnectingId(clientId);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await agencyApi.disconnectClient(orgId, clientId, {
        reason: 'User-requested Google Business Profile disassociation & cleanup',
        purgeCachedContent: true,
      });
      setActionSuccess(
        `Client disconnected (${res.connectionsRevoked} OAuth token(s) revoked, cached GBP data purged within 7-business-day SLA).`,
      );
      await Promise.all([reload(), reloadClient()]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setDisconnectingId(null);
    }
  };

  const handleToggleMembershipPerm = async (
    clientId: string,
    membershipId: string,
    field:
      | 'canViewReviews'
      | 'canDraftReplies'
      | 'canPublishReplies'
      | 'canManageConnections'
      | 'canTriggerSync',
    currentValue: boolean,
  ) => {
    if (!orgId) return;
    setActionError(null);
    try {
      await agencyApi.updateClientMembership(orgId, clientId, membershipId, {
        [field]: !currentValue,
      });
      await reloadClient();
    } catch (err) {
      setActionError(extractApiError(err).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17191E]">
            Clients &amp; Location Access Control
          </h1>
          <p className="mt-0.5 text-xs text-[#646973]">
            Workspace model:{' '}
            <strong className="text-[#17191E]">
              {activeOrg?.organization.type ?? 'BUSINESS'}
            </strong>{' '}
            · Manage agency clients, client invitations, location assignments,
            and compliant offboarding.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void reload()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {(error || actionError) && (
        <Alert tone="error">{actionError ?? error}</Alert>
      )}
      {actionSuccess && <Alert tone="success">{actionSuccess}</Alert>}

      {!isAgency && (
        <Alert tone="info" title="Self-Service Business Workspace Mode">
          This workspace is currently set to <strong>BUSINESS</strong>. You can
          still assign specific locations to internal team members below, or
          switch workspace type to <strong>AGENCY</strong> in Settings to manage
          multiple client businesses.
        </Alert>
      )}

      {(pendingInvites.length > 0 || acceptToken) && (
        <Card>
          <CardHeader>
            <CardTitle>Pending Client Invitations</CardTitle>
            <CardDescription>
              Invitations addressed to your account email across agency
              workspaces.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {pendingInvites.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E6E4DE] bg-[#FAF9F6] px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-[#17191E]">
                    {inv.agencyClient.name}
                  </span>{' '}
                  via {inv.organization.name} · Role:{' '}
                  <Badge tone="info">{inv.clientRole}</Badge>
                </div>
                <span className="text-[#646973]">
                  Expires {new Date(inv.expiresAt).toLocaleDateString()}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Token Acceptance Helper */}
      <Card>
        <CardHeader>
          <CardTitle>Accept Client Invitation Token</CardTitle>
          <CardDescription>
            Paste a single-use invitation token to activate your client portal
            access.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={handleAcceptToken}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="min-w-[260px] flex-1">
              <Input
                id="client-invite-token"
                label="Invitation token"
                placeholder="Paste invitation token..."
                value={acceptToken}
                onChange={(e) => setAcceptToken(e.target.value)}
              />
            </div>
            <Button type="submit" size="sm" isLoading={accepting}>
              <KeyRound className="h-3.5 w-3.5" />
              Accept Invitation
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Agency Clients List + Creator */}
        <Card>
          <CardHeader>
            <CardTitle>Agency Clients</CardTitle>
            <CardDescription>
              Client workspaces isolated inside {activeOrg?.organization.name}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {canManageOrg && (
              <form
                onSubmit={handleCreateClient}
                className="grid gap-3 rounded-lg border border-[#E6E4DE] bg-[#FAF9F6] p-3 sm:grid-cols-3"
              >
                <Input
                  id="new-client-name"
                  label="Client business name"
                  placeholder="Sunrise Dental"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  required
                />
                <Input
                  id="new-client-contact"
                  label="Contact name"
                  placeholder="Dr. Priya Nair"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                />
                <Input
                  id="new-client-email"
                  label="Contact email"
                  type="email"
                  placeholder="owner@clinic.com"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                />
                <div className="flex justify-end sm:col-span-3">
                  <Button type="submit" size="sm" isLoading={creatingClient}>
                    <Plus className="h-3.5 w-3.5" />
                    Add Client
                  </Button>
                </div>
              </form>
            )}

            {clients.length === 0 ? (
              <EmptyState
                icon={Briefcase}
                title="No agency clients yet"
                description="Create a client record to separate client Google connections, locations, invitations, and offboarding."
              />
            ) : (
              <div className="divide-y divide-[#EFECE6]">
                {clients.map((client) => (
                  <div
                    key={client.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-md px-2 py-3 transition-colors ${
                      selectedClientId === client.id ? 'bg-[#F7F6F2]' : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedClientId(client.id)}
                          className="text-left text-sm font-semibold text-[#17191E] hover:text-[#1D4ED8]"
                        >
                          {client.name}
                        </button>
                        <Badge tone={clientStatusTone[client.status]}>
                          {client.status}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#646973]">
                        {client.contactEmail ?? 'No contact email'} ·{' '}
                        {client._count?.locations ?? 0} location(s) ·{' '}
                        {client._count?.memberships ?? 0} member(s)
                      </p>
                      {client.offboardingDueAt && (
                        <p className="mt-0.5 text-[11px] text-[#646973]">
                          Offboarding SLA:{' '}
                          {new Date(client.offboardingDueAt).toLocaleDateString()}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedClientId(client.id)}
                      >
                        Manage
                      </Button>
                      {canManageOrg &&
                        client.status !== AgencyClientStatus.DISCONNECTED && (
                          <Button
                            size="sm"
                            variant="ghost"
                            isLoading={disconnectingId === client.id}
                            onClick={() =>
                              void handleDisconnectClient(client.id)
                            }
                          >
                            <Link2Off className="h-3.5 w-3.5 text-[#DC2626]" />
                            Disconnect
                          </Button>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Client Details: Invitations & Permissions */}
        <Card>
          <CardHeader>
            <CardTitle>
              {selectedClient
                ? `${selectedClient.name} — Access & Offboarding`
                : 'Client Permissions & Invitations'}
            </CardTitle>
            <CardDescription>
              Invite client stakeholders and manage fine-grained GBP access
              rights.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!selectedClient ? (
              <EmptyState
                icon={ShieldCheck}
                title="Select a client record"
                description="Choose an agency client on the left to send invitations, configure client permissions, or revoke Google access."
              />
            ) : (
              <>
                {canManageOrg &&
                  selectedClient.status !== AgencyClientStatus.DISCONNECTED && (
                    <form
                      onSubmit={handleSendInvite}
                      className="space-y-3 rounded-lg border border-[#E6E4DE] bg-[#FAF9F6] p-3"
                    >
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Input
                          id="invite-client-email"
                          label="Client contact email"
                          type="email"
                          placeholder="owner@client.com"
                          value={inviteEmail}
                          onChange={(e) => setInviteEmail(e.target.value)}
                          required
                        />
                        <div>
                          <label
                            htmlFor="invite-client-role"
                            className="mb-1.5 block text-xs font-medium text-[#17191E]"
                          >
                            Client role
                          </label>
                          <select
                            id="invite-client-role"
                            value={inviteRole}
                            onChange={(e) =>
                              setInviteRole(e.target.value as ClientAccessRole)
                            }
                            className="w-full rounded-lg border border-[#D9D6CE] bg-white px-3 py-2 text-sm text-[#17191E]"
                          >
                            <option value={ClientAccessRole.CLIENT_OWNER}>
                              CLIENT_OWNER (OAuth + Full Access)
                            </option>
                            <option value={ClientAccessRole.CLIENT_MANAGER}>
                              CLIENT_MANAGER (Sync + Publish)
                            </option>
                            <option value={ClientAccessRole.CLIENT_VIEWER}>
                              CLIENT_VIEWER (Read Only)
                            </option>
                          </select>
                        </div>
                      </div>
                      <Button type="submit" size="sm" isLoading={inviting}>
                        <UserPlus className="h-3.5 w-3.5" />
                        Send Client Invitation
                      </Button>

                      {generatedToken && (
                        <Alert tone="success" title="Single-use Invite Token">
                          <code className="break-all text-xs">
                            {generatedToken}
                          </code>
                        </Alert>
                      )}
                    </form>
                  )}

                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#646973]">
                    Client Memberships ({selectedClient.memberships.length})
                  </p>
                  {selectedClient.memberships.length === 0 ? (
                    <p className="text-xs text-[#646973]">
                      No accepted client users yet.
                    </p>
                  ) : (
                    selectedClient.memberships.map((m) => (
                      <div
                        key={m.id}
                        className="space-y-2 rounded-lg border border-[#E6E4DE] p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-[#17191E]">
                              {m.user.name}
                            </span>{' '}
                            <span className="text-[#646973]">
                              ({m.user.email})
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge tone="info">{m.clientRole}</Badge>
                            <Badge
                              tone={
                                m.status === 'ACTIVE' ? 'success' : 'neutral'
                              }
                            >
                              {m.status}
                            </Badge>
                          </div>
                        </div>
                        {canManageOrg && m.status === 'ACTIVE' && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {(
                              [
                                ['canViewReviews', 'Reviews'],
                                ['canDraftReplies', 'Draft'],
                                ['canPublishReplies', 'Publish'],
                                ['canTriggerSync', 'Sync'],
                                ['canManageConnections', 'OAuth Connect'],
                              ] as const
                            ).map(([field, label]) => (
                              <button
                                key={field}
                                type="button"
                                onClick={() =>
                                  void handleToggleMembershipPerm(
                                    selectedClient.id,
                                    m.id,
                                    field,
                                    m[field],
                                  )
                                }
                                className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                                  m[field]
                                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                                    : 'border-[#E6E4DE] bg-white text-[#646973]'
                                }`}
                              >
                                {m[field] ? '✓ ' : ''}
                                {label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Location Assignments */}
      <Card>
        <CardHeader>
          <CardTitle>Location Assignments</CardTitle>
          <CardDescription>
            Scope locations between organization members (MANAGER / STAFF /
            VIEWER) and agency clients.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {canManageOrg && (
            <form
              onSubmit={handleAssignLocation}
              className="grid gap-3 rounded-lg border border-[#E6E4DE] bg-[#FAF9F6] p-3 md:grid-cols-3"
            >
              <div>
                <label
                  htmlFor="assign-location"
                  className="mb-1 block text-xs font-medium text-[#17191E]"
                >
                  Location
                </label>
                <select
                  id="assign-location"
                  value={assignLocationId}
                  onChange={(e) => setAssignLocationId(e.target.value)}
                  className="w-full rounded-lg border border-[#D9D6CE] bg-white px-3 py-2 text-sm"
                  required
                >
                  <option value="">Select location...</option>
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="assign-client"
                  className="mb-1 block text-xs font-medium text-[#17191E]"
                >
                  Agency Client (optional)
                </label>
                <select
                  id="assign-client"
                  value={assignClientId}
                  onChange={(e) => setAssignClientId(e.target.value)}
                  className="w-full rounded-lg border border-[#D9D6CE] bg-white px-3 py-2 text-sm"
                >
                  <option value="">None</option>
                  {clients
                    .filter((c) => c.status !== AgencyClientStatus.DISCONNECTED)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="assign-member"
                  className="mb-1 block text-xs font-medium text-[#17191E]"
                >
                  Team Member (optional)
                </label>
                <select
                  id="assign-member"
                  value={assignMembershipId}
                  onChange={(e) => setAssignMembershipId(e.target.value)}
                  className="w-full rounded-lg border border-[#D9D6CE] bg-white px-3 py-2 text-sm"
                >
                  <option value="">None</option>
                  {members
                    .filter((m) => m.status === 'ACTIVE')
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.user.name} ({m.role})
                      </option>
                    ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 md:col-span-3">
                <div className="flex flex-wrap items-center gap-4 text-xs text-[#17191E]">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={permSync}
                      onChange={(e) => setPermSync(e.target.checked)}
                    />
                    Can Sync
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={permDraft}
                      onChange={(e) => setPermDraft(e.target.checked)}
                    />
                    Can Draft Replies
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={permPublish}
                      onChange={(e) => setPermPublish(e.target.checked)}
                    />
                    Can Publish Replies
                  </label>
                </div>
                <Button type="submit" size="sm" isLoading={assigning}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Save Assignment
                </Button>
              </div>
            </form>
          )}

          {assignments.length === 0 ? (
            <EmptyState
              icon={MapPin}
              title="No explicit location assignments"
              description="Assign locations to agency clients or individual MANAGER/STAFF members to restrict access scope."
            />
          ) : (
            <div className="divide-y divide-[#EFECE6]">
              {assignments.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#17191E]">
                      {a.location.name}
                    </p>
                    <p className="text-[#646973]">
                      {a.agencyClient ? `Client: ${a.agencyClient.name}` : ''}
                      {a.agencyClient && a.membership ? ' · ' : ''}
                      {a.membership
                        ? `Member: ${a.membership.user.name} (${a.membership.role})`
                        : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {a.canSync && <Badge tone="info">Sync</Badge>}
                    {a.canDraftReply && <Badge tone="neutral">Draft</Badge>}
                    {a.canPublishReply && <Badge tone="success">Publish</Badge>}
                    {canManageOrg && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void agencyApi
                            .unassignLocation(orgId!, a.id)
                            .then(() => reload())
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[#DC2626]" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
