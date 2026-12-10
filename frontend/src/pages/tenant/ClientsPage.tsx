import { useState, type FormEvent } from 'react';
import {
  Briefcase,
  CheckCircle2,
  KeyRound,
  Link2,
  Link2Off,
  MapPin,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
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
  GoogleAuthModel,
  GoogleConnectionStatus,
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

const connStatusTone: Record<
  GoogleConnectionStatus,
  'success' | 'warning' | 'neutral'
> = {
  ACTIVE: 'success',
  REAUTH_REQUIRED: 'warning',
  DISCONNECTED: 'neutral',
};

export function ClientsPage() {
  const { user, activeOrg, canManageOrg, refreshWorkspace } = useAuth();
  const orgId = activeOrg?.organization.id ?? null;
  const isAgency = activeOrg?.organization.type === OrganizationType.AGENCY;
  const [searchParams] = useSearchParams();
  const googleConnectedFlag = searchParams.get('google_connected');
  const googleErrorParam = searchParams.get('google_error');

  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [clientAuthModel, setClientAuthModel] = useState<GoogleAuthModel>(
    GoogleAuthModel.OWNER_OAUTH,
  );
  const [connectingClientGoogle, setConnectingClientGoogle] = useState(false);
  const [syncingClientId, setSyncingClientId] = useState<string | null>(null);
  const [busyClientConnId, setBusyClientConnId] = useState<string | null>(null);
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

  const handleConnectClientGoogle = async (clientId: string) => {
    if (!orgId) return;
    setConnectingClientGoogle(true);
    setActionError(null);
    try {
      const { authorizationUrl } = await googleApi.getConnectUrl(
        orgId,
        '/clients',
        {
          agencyClientId: clientId,
          authModel: clientAuthModel,
        },
      );
      window.location.href = authorizationUrl;
    } catch (err) {
      setActionError(extractApiError(err).message);
      setConnectingClientGoogle(false);
    }
  };

  const handleReconnectClientGoogle = async (connectionId: string) => {
    if (!orgId) return;
    setBusyClientConnId(connectionId);
    setActionError(null);
    try {
      const { authorizationUrl } = await googleApi.getReconnectUrl(
        orgId,
        connectionId,
        '/clients',
      );
      window.location.href = authorizationUrl;
    } catch (err) {
      setActionError(extractApiError(err).message);
      setBusyClientConnId(null);
    }
  };

  const handleSyncClient = async (clientId: string) => {
    if (!orgId) return;
    setSyncingClientId(clientId);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await agencyApi.syncClient(orgId, clientId, false);
      if ('connectionsProcessed' in res) {
        const failed = res.results.filter((r) => r.status === 'failed').length;
        setActionSuccess(
          `Client sync complete across ${res.connectionsProcessed} Google connection(s): ${res.accountsSynced} GBP account(s), ${res.locationsSynced} location(s)${
            failed > 0 ? ` (${failed} connection error(s))` : ''
          }.`,
        );
        if (res.warnings.length > 0 && failed > 0) {
          setActionError(res.warnings.join(' | '));
        }
      } else {
        setActionSuccess('Client background sync queued.');
      }
      await Promise.all([reload(), reloadClient()]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setSyncingClientId(null);
    }
  };

  const handleSyncClientConnection = async (connectionId: string) => {
    if (!orgId) return;
    setBusyClientConnId(connectionId);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await googleApi.syncConnection(orgId, connectionId, false);
      if ('connectionId' in res) {
        setActionSuccess(
          `Synced ${res.accountsSynced} GBP account(s) and ${res.locationsSynced} location(s).`,
        );
      } else {
        setActionSuccess('Connection sync queued.');
      }
      await Promise.all([reload(), reloadClient()]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyClientConnId(null);
    }
  };

  const handleDisconnectClientConnection = async (connectionId: string) => {
    if (!orgId) return;
    setBusyClientConnId(connectionId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await googleApi.disconnectConnection(orgId, connectionId);
      setActionSuccess('Client Google connection disconnected and revoked.');
      await Promise.all([reload(), reloadClient()]);
    } catch (err) {
      setActionError(extractApiError(err).message);
    } finally {
      setBusyClientConnId(null);
    }
  };

  const selectedClientMembership = selectedClient?.memberships.find(
    (m) => m.user.id === user?.id && m.status === 'ACTIVE',
  );
  const canManageSelectedClientConnections =
    canManageOrg || Boolean(selectedClientMembership?.canManageConnections);
  const canSyncSelectedClient =
    canManageOrg ||
    Boolean(selectedClientMembership?.canTriggerSync) ||
    Boolean(selectedClientMembership?.canManageConnections);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
            Clients &amp; Location Access Control
          </h1>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Workspace model:{' '}
            <strong className="text-[#17181C]">
              {activeOrg?.organization.type ?? 'BUSINESS'}
            </strong>{' '}
            · Manage agency clients, client invitations, location assignments,
            and compliant offboarding.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void reload()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {googleConnectedFlag === '1' && (
        <Alert tone="success" title="Client Google account connected">
          Google Business Profile OAuth succeeded and background sync has been
          queued for this client.
        </Alert>
      )}
      {googleErrorParam && (
        <Alert tone="error" title="Google OAuth error">
          {googleErrorParam}
        </Alert>
      )}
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
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-[#17181C]">
                    {inv.agencyClient.name}
                  </span>{' '}
                  via {inv.organization.name} · Role:{' '}
                  <Badge tone="info">{inv.clientRole}</Badge>
                </div>
                <span className="text-[#6B7280]">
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
                className="grid gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] p-3 sm:grid-cols-3"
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
              <div className="divide-y divide-[#ECEEF1]">
                {clients.map((client) => (
                  <div
                    key={client.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-md px-2 py-3 transition-colors ${
                      selectedClientId === client.id ? 'bg-[#F7F8FA]' : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedClientId(client.id)}
                          className="text-left text-sm font-semibold text-[#17181C] hover:text-[#5E6AD2]"
                        >
                          {client.name}
                        </button>
                        <Badge tone={clientStatusTone[client.status]}>
                          {client.status}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#6B7280]">
                        {client.contactEmail ?? 'No contact email'} ·{' '}
                        {client._count?.googleConnections ?? 0} Google account(s) ·{' '}
                        {client._count?.locations ?? 0} location(s) ·{' '}
                        {client._count?.memberships ?? 0} member(s)
                      </p>
                      {client.offboardingDueAt && (
                        <p className="mt-0.5 text-[11px] text-[#6B7280]">
                          Offboarding SLA:{' '}
                          {new Date(client.offboardingDueAt).toLocaleDateString()}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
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
                {/* Client Google Accounts & Synchronization */}
                {selectedClient.status !== AgencyClientStatus.DISCONNECTED && (
                  <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-[#17181C]">
                          Client Google Accounts (
                          {selectedClient.googleConnections.length})
                        </p>
                        <p className="text-[11px] text-[#6B7280]">
                          Connect multiple Google accounts per client and sync
                          independently.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {canSyncSelectedClient &&
                          selectedClient.googleConnections.some(
                            (c) => c.status === GoogleConnectionStatus.ACTIVE,
                          ) && (
                            <Button
                              size="sm"
                              variant="secondary"
                              isLoading={syncingClientId === selectedClient.id}
                              onClick={() =>
                                void handleSyncClient(selectedClient.id)
                              }
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              Sync Client
                            </Button>
                          )}
                      </div>
                    </div>

                    {canManageSelectedClientConnections && (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Client Google Authorization Model"
                          value={clientAuthModel}
                          onChange={(e) =>
                            setClientAuthModel(
                              e.target.value as GoogleAuthModel,
                            )
                          }
                          className="rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
                        >
                          <option value={GoogleAuthModel.OWNER_OAUTH}>
                            Owner OAuth (Recommended)
                          </option>
                          <option value={GoogleAuthModel.AGENCY_MANAGER}>
                            Agency Manager Access
                          </option>
                        </select>
                        <Button
                          size="sm"
                          isLoading={connectingClientGoogle}
                          onClick={() =>
                            void handleConnectClientGoogle(selectedClient.id)
                          }
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          Add Google Account
                        </Button>
                      </div>
                    )}

                    {selectedClient.googleConnections.length === 0 ? (
                      <p className="text-xs text-[#6B7280]">
                        No Google accounts connected for this client yet.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {selectedClient.googleConnections.map((conn) => {
                          const connAccounts = (
                            selectedClient.googleAccounts ?? []
                          ).filter((a) => a.googleConnectionId === conn.id);
                          const connLocationCount = connAccounts.reduce(
                            (sum, a) => sum + (a._count?.locations ?? 0),
                            0,
                          );

                          return (
                            <div
                              key={conn.id}
                              className="rounded-lg border border-[#E5E7EB] bg-white p-2.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate font-semibold text-[#17181C]">
                                      {conn.googleEmail ?? conn.id}
                                    </span>
                                    <Badge tone={connStatusTone[conn.status]}>
                                      {conn.status}
                                    </Badge>
                                    <Badge tone="neutral">{conn.authModel}</Badge>
                                  </div>
                                  <p className="mt-0.5 text-[11px] text-[#6B7280]">
                                    {conn._count?.googleAccounts ??
                                      connAccounts.length}{' '}
                                    GBP account(s) · {connLocationCount}{' '}
                                    location(s) · Last sync:{' '}
                                    {conn.lastSyncedAt
                                      ? new Date(
                                          conn.lastSyncedAt,
                                        ).toLocaleString()
                                      : 'Never'}
                                  </p>
                                  {conn.lastError && (
                                    <p className="mt-1 text-[11px] text-[#B45309]">
                                      {conn.lastError}
                                    </p>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  {canSyncSelectedClient &&
                                    conn.status ===
                                      GoogleConnectionStatus.ACTIVE && (
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        isLoading={busyClientConnId === conn.id}
                                        onClick={() =>
                                          void handleSyncClientConnection(
                                            conn.id,
                                          )
                                        }
                                      >
                                        <RefreshCw className="h-3 w-3" />
                                        Sync
                                      </Button>
                                    )}
                                  {canManageSelectedClientConnections && (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      disabled={busyClientConnId === conn.id}
                                      onClick={() =>
                                        void handleReconnectClientGoogle(
                                          conn.id,
                                        )
                                      }
                                    >
                                      <RotateCw className="h-3 w-3" />
                                      Reconnect
                                    </Button>
                                  )}
                                  {canManageSelectedClientConnections &&
                                    conn.status !==
                                      GoogleConnectionStatus.DISCONNECTED && (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        disabled={busyClientConnId === conn.id}
                                        onClick={() =>
                                          void handleDisconnectClientConnection(
                                            conn.id,
                                          )
                                        }
                                      >
                                        <Trash2 className="h-3 w-3 text-[#DC2626]" />
                                      </Button>
                                    )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {selectedClient.locations.length > 0 && (
                      <div className="border-t border-[#ECEEF1] pt-2.5">
                        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                          Client Locations ({selectedClient.locations.length})
                        </p>
                        <div className="grid gap-1.5 sm:grid-cols-2">
                          {selectedClient.locations.map((loc) => (
                            <div
                              key={loc.id}
                              className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-2 text-[11px]"
                            >
                              <p className="truncate font-semibold text-[#17181C]">
                                {loc.name}
                              </p>
                              <p className="truncate text-[#6B7280]">
                                {loc.address ??
                                  loc.primaryCategory ??
                                  'Synced location'}{' '}
                                · {loc.totalReviewCount} review(s)
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {canManageOrg &&
                  selectedClient.status !== AgencyClientStatus.DISCONNECTED && (
                    <form
                      onSubmit={handleSendInvite}
                      className="space-y-3 rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] p-3"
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
                            className="mb-1.5 block text-xs font-medium text-[#17181C]"
                          >
                            Client role
                          </label>
                          <select
                            id="invite-client-role"
                            value={inviteRole}
                            onChange={(e) =>
                              setInviteRole(e.target.value as ClientAccessRole)
                            }
                            className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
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
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    Client Memberships ({selectedClient.memberships.length})
                  </p>
                  {selectedClient.memberships.length === 0 ? (
                    <p className="text-xs text-[#6B7280]">
                      No accepted client users yet.
                    </p>
                  ) : (
                    selectedClient.memberships.map((m) => (
                      <div
                        key={m.id}
                        className="space-y-2 rounded-lg border border-[#E5E7EB] p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-[#17181C]">
                              {m.user.name}
                            </span>{' '}
                            <span className="text-[#6B7280]">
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
                                    : 'border-[#E5E7EB] bg-white text-[#6B7280]'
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
              className="grid gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] p-3 md:grid-cols-3"
            >
              <div>
                <label
                  htmlFor="assign-location"
                  className="mb-1 block text-xs font-medium text-[#17181C]"
                >
                  Location
                </label>
                <select
                  id="assign-location"
                  value={assignLocationId}
                  onChange={(e) => setAssignLocationId(e.target.value)}
                  className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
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
                  className="mb-1 block text-xs font-medium text-[#17181C]"
                >
                  Agency Client (optional)
                </label>
                <select
                  id="assign-client"
                  value={assignClientId}
                  onChange={(e) => setAssignClientId(e.target.value)}
                  className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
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
                  className="mb-1 block text-xs font-medium text-[#17181C]"
                >
                  Team Member (optional)
                </label>
                <select
                  id="assign-member"
                  value={assignMembershipId}
                  onChange={(e) => setAssignMembershipId(e.target.value)}
                  className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#17181C] transition-colors focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15"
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
                <div className="flex flex-wrap items-center gap-4 text-xs text-[#17181C]">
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
            <div className="divide-y divide-[#ECEEF1]">
              {assignments.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#17181C]">
                      {a.location.name}
                    </p>
                    <p className="text-[#6B7280]">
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
