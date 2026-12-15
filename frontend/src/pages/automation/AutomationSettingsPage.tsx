import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  History,
  Lock,
  Power,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  automationApi,
  type AutomationPolicyHistoryItem,
  type BrandTone,
  type EffectiveLocationPolicy,
  type EmergencyStopState,
  type OrganizationAutomationResponse,
  type ReplyMode,
} from '../../api/automation.api';
import { extractApiError } from '../../api/errors';
import { googleApi } from '../../api/google.api';
import { platformApiService } from '../../api/platform.api';
import {
  buildSwrKey,
  isSwrFresh,
  readSwrCache,
  writeSwrCache,
} from '../../lib/query-cache';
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
import {
  PERMISSION_KEYS,
  hasPlatformPermission,
  hasTenantPermission,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { PlatformRole } from '../../types/api';

const REPLY_MODE_OPTIONS: Array<{
  value: ReplyMode;
  label: string;
  description: string;
}> = [
  {
    value: 'DISABLED',
    label: 'Disabled (Default)',
    description: 'No automatic AI analysis, drafting, or publishing.',
  },
  {
    value: 'MANUAL',
    label: 'Manual',
    description: 'Users trigger AI drafts and publish manually.',
  },
  {
    value: 'APPROVAL_QUEUE',
    label: 'Approval Queue',
    description: 'AI drafts replies automatically and routes all to human approval.',
  },
  {
    value: 'AUTO_PILOT',
    label: 'Auto-Pilot',
    description:
      '4–5★ low-risk reviews auto-publish only with explicit Super Admin consent; 1–3★ & high-risk always escalate.',
  },
];

const TONE_OPTIONS: Array<{ value: BrandTone; label: string }> = [
  { value: 'PROFESSIONAL', label: 'Professional' },
  { value: 'WARM', label: 'Warm & Welcoming' },
  { value: 'CONCISE', label: 'Concise' },
  { value: 'EMPATHETIC', label: 'Empathetic' },
  { value: 'APOLOGETIC', label: 'Apologetic' },
];

interface SimpleLocationOption {
  id: string;
  name: string;
}

export function AutomationSettingsPage() {
  const platformAuth = usePlatformAuth();
  const tenantAuth = useAuth();
  const isPlatformMode = Boolean(platformAuth.admin);
  const isSuperAdmin =
    platformAuth.admin?.role === PlatformRole.SUPER_ADMIN;

  const canManage = isPlatformMode
    ? hasPlatformPermission(platformAuth.admin, PERMISSION_KEYS.AUTOMATION_MANAGE)
    : hasTenantPermission(
        tenantAuth.activeOrg?.membership.effectivePermissions,
        PERMISSION_KEYS.AUTOMATION_MANAGE,
      );

  const canViewLogs = isPlatformMode
    ? hasPlatformPermission(
        platformAuth.admin,
        PERMISSION_KEYS.AUTOMATION_VIEW_LOGS,
      )
    : hasTenantPermission(
        tenantAuth.activeOrg?.membership.effectivePermissions,
        PERMISSION_KEYS.AUTOMATION_VIEW_LOGS,
      );

  const businesses = useMemo(() => {
    if (isPlatformMode) {
      return platformAuth.businesses.map((b) => ({ id: b.id, name: b.name }));
    }
    return tenantAuth.organizations.map((o) => ({
      id: o.organization.id,
      name: o.organization.name,
    }));
  }, [isPlatformMode, platformAuth.businesses, tenantAuth.organizations]);

  const [selectedOrgIdState, setSelectedOrgIdState] = useState<string>(
    () =>
      (isPlatformMode
        ? platformAuth.activeBusinessId ?? platformAuth.businesses[0]?.id
        : tenantAuth.activeOrg?.organization.id ??
          tenantAuth.organizations[0]?.organization.id) ?? '',
  );
  const selectedOrgId = selectedOrgIdState || businesses[0]?.id || '';
  const setSelectedOrgId = setSelectedOrgIdState;
  const [selectedLocationId, setSelectedLocationId] = useState<string>('');
  const [locations, setLocations] = useState<SimpleLocationOption[]>([]);

  const [orgData, setOrgData] = useState<OrganizationAutomationResponse | null>(
    null,
  );
  const [locData, setLocData] = useState<EffectiveLocationPolicy | null>(null);
  const [emergencyStop, setEmergencyStop] = useState<EmergencyStopState | null>(
    null,
  );
  const [history, setHistory] = useState<AutomationPolicyHistoryItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [consentSaving, setConsentSaving] = useState(false);
  const [emergencySaving, setEmergencySaving] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Editable form state
  const [useOrgDefaults, setUseOrgDefaults] = useState(true);
  const [replyMode, setReplyMode] = useState<ReplyMode>('DISABLED');
  const [autoPilotEnabled, setAutoPilotEnabled] = useState(false);
  const [minRating, setMinRating] = useState(4);
  const [maxRating, setMaxRating] = useState(5);
  const [defaultTone, setDefaultTone] = useState<BrandTone>('PROFESSIONAL');
  const [matchLanguage, setMatchLanguage] = useState(true);
  const [customInstructions, setCustomInstructions] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [emergencyReason, setEmergencyReason] = useState('');

  const hydrateFormFromOrg = useCallback((res: OrganizationAutomationResponse) => {
    setReplyMode(res.policy.replyMode);
    setAutoPilotEnabled(res.policy.autoPilotEnabled);
    setMinRating(res.policy.minAutoPublishRating);
    setMaxRating(res.policy.maxAutoPublishRating);
    setDefaultTone(res.policy.defaultTone);
    setMatchLanguage(res.policy.matchReviewerLanguage);
    setCustomInstructions(res.policy.customInstructions ?? '');
    setConsentConfirmed(false);
    setChangeReason('');
  }, []);

  const hydrateFormFromLocation = useCallback((res: EffectiveLocationPolicy) => {
    setUseOrgDefaults(res.useOrganizationDefaults);
    setReplyMode(res.locationPolicy.replyMode);
    setAutoPilotEnabled(res.locationPolicy.autoPilotEnabled);
    setMinRating(res.locationPolicy.minAutoPublishRating);
    setMaxRating(res.locationPolicy.maxAutoPublishRating);
    setDefaultTone(res.locationPolicy.defaultTone);
    setMatchLanguage(res.locationPolicy.matchReviewerLanguage);
    setCustomInstructions(res.locationPolicy.customInstructions ?? '');
    setConsentConfirmed(false);
    setChangeReason('');
  }, []);

  const loadData = useCallback(async () => {
    if (!selectedOrgId) {
      setLoading(false);
      return;
    }
    const swrKey = buildSwrKey('automation-settings', [
      isPlatformMode,
      selectedOrgId,
      selectedLocationId,
      canViewLogs,
    ]);
    type CachedAutoSettings = {
      orgData: OrganizationAutomationResponse;
      locations: Array<{ id: string; name: string }>;
      locData: EffectiveLocationPolicy | null;
      history: AutomationPolicyHistoryItem[];
    };
    const cached = readSwrCache<CachedAutoSettings>(swrKey);
    if (cached) {
      setOrgData(cached.data.orgData);
      setLocations(cached.data.locations);
      setLocData(cached.data.locData);
      setHistory(cached.data.history);
      if (cached.data.locData) hydrateFormFromLocation(cached.data.locData);
      else hydrateFormFromOrg(cached.data.orgData);
      setLoading(false);
      setError(null);
    } else {
      setLoading(true);
      setError(null);
    }
    try {
      const emergency = await automationApi.getEmergencyStop(isPlatformMode);
      setEmergencyStop(emergency);
      if (cached && isSwrFresh(cached)) return;

      const [orgSettings, locList] = await Promise.all([
        automationApi.getOrganizationSettings(isPlatformMode, selectedOrgId),
        isPlatformMode
          ? platformApiService.listBusinessLocations(selectedOrgId)
          : googleApi.listLocations(selectedOrgId),
      ]);

      const mappedLocs = locList.map((l) => ({ id: l.id, name: l.name }));
      setOrgData(orgSettings);
      setLocations(mappedLocs);

      let locSettings: EffectiveLocationPolicy | null = null;
      if (selectedLocationId && locList.some((l) => l.id === selectedLocationId)) {
        locSettings = await automationApi.getLocationSettings(
          isPlatformMode,
          selectedOrgId,
          selectedLocationId,
        );
        setLocData(locSettings);
        hydrateFormFromLocation(locSettings);
      } else {
        if (selectedLocationId) setSelectedLocationId('');
        setLocData(null);
        hydrateFormFromOrg(orgSettings);
      }

      const logs = canViewLogs
        ? await automationApi.getPolicyHistory(
            isPlatformMode,
            selectedOrgId,
            selectedLocationId || undefined,
          )
        : [];
      setHistory(logs);
      writeSwrCache(swrKey, {
        orgData: orgSettings,
        locations: mappedLocs,
        locData: locSettings,
        history: logs,
      });
    } catch (err) {
      if (!cached) setError(extractApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [
    canViewLogs,
    hydrateFormFromLocation,
    hydrateFormFromOrg,
    isPlatformMode,
    selectedLocationId,
    selectedOrgId,
  ]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) {
        void loadData();
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [loadData]);

  const handleResetForm = () => {
    setError(null);
    setSuccessMsg(null);
    if (selectedLocationId && locData) {
      hydrateFormFromLocation(locData);
    } else if (orgData) {
      hydrateFormFromOrg(orgData);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId || !canManage) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const safeAutoPilot =
        replyMode === 'AUTO_PILOT' ? autoPilotEnabled : false;
      if (selectedLocationId && locData) {
        const updated = await automationApi.updateLocationSettings(
          isPlatformMode,
          selectedOrgId,
          selectedLocationId,
          {
            useOrganizationDefaults: useOrgDefaults,
            replyMode,
            autoPilotEnabled: safeAutoPilot,
            minAutoPublishRating: minRating,
            maxAutoPublishRating: maxRating,
            defaultTone,
            matchReviewerLanguage: matchLanguage,
            customInstructions: customInstructions.trim() || null,
            expectedPolicyVersion: locData.locationPolicy.policyVersion,
            reason: changeReason.trim() || undefined,
          },
        );
        setLocData(updated);
        hydrateFormFromLocation(updated);
        setSuccessMsg('Location automation policy saved.');
      } else if (orgData) {
        const updated = await automationApi.updateOrganizationSettings(
          isPlatformMode,
          selectedOrgId,
          {
            replyMode,
            autoPilotEnabled: safeAutoPilot,
            minAutoPublishRating: minRating,
            maxAutoPublishRating: maxRating,
            defaultTone,
            matchReviewerLanguage: matchLanguage,
            customInstructions: customInstructions.trim() || null,
            expectedPolicyVersion: orgData.policy.policyVersion,
            reason: changeReason.trim() || undefined,
          },
        );
        setOrgData(updated);
        hydrateFormFromOrg(updated);
        setSuccessMsg('Business automation defaults saved.');
      }

      if (canViewLogs) {
        const logs = await automationApi.getPolicyHistory(
          isPlatformMode,
          selectedOrgId,
          selectedLocationId || undefined,
        );
        setHistory(logs);
      }
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setSaving(false);
    }
  };

  const handleConsentAction = async (grant: boolean) => {
    if (!selectedOrgId || !isSuperAdmin) return;
    setConsentSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      if (selectedLocationId) {
        const updated = grant
          ? await automationApi.grantLocationConsent(
              selectedOrgId,
              selectedLocationId,
              consentConfirmed,
              changeReason.trim() || undefined,
            )
          : await automationApi.revokeLocationConsent(
              selectedOrgId,
              selectedLocationId,
              changeReason.trim() || undefined,
            );
        setLocData(updated);
        hydrateFormFromLocation(updated);
      } else {
        const updated = grant
          ? await automationApi.grantOrganizationConsent(
              selectedOrgId,
              consentConfirmed,
              changeReason.trim() || undefined,
            )
          : await automationApi.revokeOrganizationConsent(
              selectedOrgId,
              changeReason.trim() || undefined,
            );
        setOrgData(updated);
        hydrateFormFromOrg(updated);
      }
      setSuccessMsg(
        grant
          ? 'Explicit automatic publishing consent granted.'
          : 'Automatic publishing consent revoked.',
      );
      if (canViewLogs) {
        const logs = await automationApi.getPolicyHistory(
          isPlatformMode,
          selectedOrgId,
          selectedLocationId || undefined,
        );
        setHistory(logs);
      }
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setConsentSaving(false);
    }
  };

  const handleEmergencyStop = async (active: boolean) => {
    if (!isSuperAdmin) return;
    setEmergencySaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const next = await automationApi.setEmergencyStop({
        active,
        reason: emergencyReason.trim() || undefined,
      });
      setEmergencyStop(next);
      setEmergencyReason('');
      setSuccessMsg(
        active
          ? 'Global emergency stop activated across all businesses.'
          : 'Global emergency stop deactivated.',
      );
      await loadData();
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setEmergencySaving(false);
    }
  };

  if (businesses.length === 0 && !loading) {
    return (
      <EmptyState
        icon={Bot}
        title="No authorized businesses"
        description="Assign or create a business before configuring review automation policies."
      />
    );
  }

  const activeConsentGranted = selectedLocationId
    ? locData?.locationPolicy.autoPublishConsent ?? false
    : orgData?.policy.autoPublishConsent ?? false;
  const activePolicyVersion = selectedLocationId
    ? locData?.locationPolicy.policyVersion
    : orgData?.policy.policyVersion;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17181C]">
            Review Automation Settings
          </h1>
          <p className="mt-1 text-xs text-[#6B7280]">
            Configure default AI reply modes, rating eligibility, brand voice, and
            explicit Auto-Pilot publishing safeguards.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activePolicyVersion !== undefined && (
            <Badge tone="neutral">Policy v{activePolicyVersion}</Badge>
          )}
          <Badge
            tone={
              emergencyStop?.active || emergencyStop?.verified === false
                ? 'danger'
                : 'success'
            }
          >
            {emergencyStop?.active
              ? 'Emergency Stop Active'
              : 'Automation Operational'}
          </Badge>
        </div>
      </div>

      {/* Global Emergency Stop Banner & Super Admin Control */}
      <Card
        className={
          emergencyStop?.active || emergencyStop?.verified === false
            ? 'border-[#FCA5A5] bg-[#FEF2F2]'
            : undefined
        }
      >
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#17181C]">
              {emergencyStop?.active ? (
                <ShieldAlert className="h-4 w-4 text-[#DC2626]" />
              ) : (
                <Power className="h-4 w-4 text-[#059669]" />
              )}
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-[#17181C]">
                Global Automation Emergency Stop
              </p>
              <p className="text-xs text-[#6B7280]">
                {emergencyStop?.active
                  ? `ACTIVE${emergencyStop.reason ? ` — ${emergencyStop.reason}` : ''}. All automatic review processing and publishing is halted.`
                  : 'Inactive. Only Super Admin can trigger an immediate platform-wide halt.'}
              </p>
            </div>
          </div>

          {isSuperAdmin ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="text"
                placeholder="Reason (optional)"
                value={emergencyReason}
                onChange={(e) => setEmergencyReason(e.target.value)}
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
              />
              {emergencyStop?.active ? (
                <Button
                  size="sm"
                  variant="secondary"
                  isLoading={emergencySaving}
                  onClick={() => void handleEmergencyStop(false)}
                >
                  Resume Automation
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="danger"
                  isLoading={emergencySaving}
                  onClick={() => void handleEmergencyStop(true)}
                >
                  Activate Emergency Stop
                </Button>
              )}
            </div>
          ) : (
            <Badge tone="neutral">
              <Lock className="mr-1 h-3 w-3" />
              Super Admin Controlled
            </Badge>
          )}
        </CardContent>
      </Card>

      {/* Business & Location Selectors */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="automation-business-select"
              className="mb-1.5 block text-xs font-medium text-[#374151]"
            >
              Business
            </label>
            <select
              id="automation-business-select"
              value={selectedOrgId}
              onChange={(e) => {
                setSelectedOrgId(e.target.value);
                setSelectedLocationId('');
              }}
              className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
            >
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="automation-location-select"
              className="mb-1.5 block text-xs font-medium text-[#374151]"
            >
              Scope (Business Defaults or Specific Location)
            </label>
            <select
              id="automation-location-select"
              value={selectedLocationId}
              onChange={(e) => setSelectedLocationId(e.target.value)}
              className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
            >
              <option value="">Business-wide Defaults</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  Location: {loc.name}
                </option>
              ))}
            </select>
          </div>
        </CardContent>
      </Card>

      {error && <Alert tone="error">{error}</Alert>}
      {successMsg && <Alert tone="success">{successMsg}</Alert>}

      {loading ? (
        <LoadingState label="Loading automation policy..." />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <form onSubmit={handleSave} className="space-y-6 lg:col-span-2">
            <Card>
              <CardHeader>
                <CardTitle>
                  {selectedLocationId
                    ? `Location Policy: ${locData?.locationName ?? ''}`
                    : `Business Defaults: ${orgData?.organizationName ?? ''}`}
                </CardTitle>
                <CardDescription>
                  All new policies start DISABLED. Auto-Pilot publishing is
                  restricted to 4–5 star low-risk reviews with explicit Super
                  Admin consent.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                {selectedLocationId && (
                  <label className="flex items-start justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] p-3">
                    <div>
                      <p className="text-xs font-semibold text-[#17181C]">
                        Inherit business-wide defaults
                      </p>
                      <p className="text-[11px] text-[#6B7280]">
                        When enabled, this location uses the parent business
                        automation policy.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={useOrgDefaults}
                      disabled={!canManage}
                      onChange={(e) => setUseOrgDefaults(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#5E6AD2]"
                    />
                  </label>
                )}

                {(!selectedLocationId || !useOrgDefaults) && (
                  <>
                    <div className="space-y-2">
                      <span className="block text-xs font-medium text-[#374151]">
                        Automation Mode
                      </span>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {REPLY_MODE_OPTIONS.map((opt) => {
                          const selected = replyMode === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={!canManage}
                              onClick={() => {
                                setReplyMode(opt.value);
                                if (opt.value !== 'AUTO_PILOT') {
                                  setAutoPilotEnabled(false);
                                }
                              }}
                              className={`rounded-lg border p-3 text-left transition ${
                                selected
                                  ? 'border-[#5E6AD2] bg-[#EEF2FF]/60'
                                  : 'border-[#E5E7EB] bg-white hover:bg-[#F9FAFB]'
                              } disabled:cursor-not-allowed disabled:opacity-60`}
                            >
                              <p className="text-xs font-semibold text-[#17181C]">
                                {opt.label}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[#6B7280]">
                                {opt.description}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {replyMode === 'AUTO_PILOT' && (
                      <div className="space-y-4 rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] p-4">
                        <label className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-xs font-semibold text-[#17181C]">
                              Enable Auto-Pilot routing
                            </p>
                            <p className="text-[11px] text-[#6B7280]">
                              Still requires explicit Super Admin consent below
                              before any reply can auto-publish.
                            </p>
                          </div>
                          <input
                            type="checkbox"
                            checked={autoPilotEnabled}
                            disabled={!canManage}
                            onChange={(e) =>
                              setAutoPilotEnabled(e.target.checked)
                            }
                            className="mt-0.5 h-4 w-4 accent-[#5E6AD2]"
                          />
                        </label>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label
                              htmlFor="min-rating"
                              className="mb-1 block text-xs font-medium text-[#374151]"
                            >
                              Minimum Auto-Publish Rating
                            </label>
                            <select
                              id="min-rating"
                              value={minRating}
                              disabled={!canManage}
                              onChange={(e) =>
                                setMinRating(Number(e.target.value))
                              }
                              className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#17181C]"
                            >
                              <option value={4}>4 Stars</option>
                              <option value={5}>5 Stars</option>
                            </select>
                          </div>
                          <div>
                            <label
                              htmlFor="max-rating"
                              className="mb-1 block text-xs font-medium text-[#374151]"
                            >
                              Maximum Auto-Publish Rating
                            </label>
                            <select
                              id="max-rating"
                              value={maxRating}
                              disabled={!canManage}
                              onChange={(e) =>
                                setMaxRating(Number(e.target.value))
                              }
                              className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#17181C]"
                            >
                              <option value={4} disabled={minRating > 4}>
                                4 Stars
                              </option>
                              <option value={5}>5 Stars</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="default-tone"
                          className="mb-1.5 block text-xs font-medium text-[#374151]"
                        >
                          Default AI Response Tone
                        </label>
                        <select
                          id="default-tone"
                          value={defaultTone}
                          disabled={!canManage}
                          onChange={(e) =>
                            setDefaultTone(e.target.value as BrandTone)
                          }
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#17181C]"
                        >
                          {TONE_OPTIONS.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <label className="flex items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] px-3 py-2">
                        <div>
                          <p className="text-xs font-medium text-[#17181C]">
                            Match reviewer language
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            Reply in the customer’s detected language
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={matchLanguage}
                          disabled={!canManage}
                          onChange={(e) => setMatchLanguage(e.target.checked)}
                          className="h-4 w-4 accent-[#5E6AD2]"
                        />
                      </label>
                    </div>

                    <div>
                      <label
                        htmlFor="custom-instructions"
                        className="mb-1.5 block text-xs font-medium text-[#374151]"
                      >
                        Business-Specific Response Instructions
                      </label>
                      <textarea
                        id="custom-instructions"
                        rows={3}
                        maxLength={1000}
                        disabled={!canManage}
                        placeholder="e.g. Thank guests by name when available, invite feedback via our official support email, never promise discounts or refunds."
                        value={customInstructions}
                        onChange={(e) => setCustomInstructions(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3 text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none disabled:bg-[#F9FAFB]"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label
                    htmlFor="policy-reason"
                    className="mb-1.5 block text-xs font-medium text-[#374151]"
                  >
                    Audit Note (Optional)
                  </label>
                  <input
                    id="policy-reason"
                    type="text"
                    maxLength={300}
                    disabled={!canManage}
                    placeholder="Reason for policy change"
                    value={changeReason}
                    onChange={(e) => setChangeReason(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none disabled:bg-[#F9FAFB]"
                  />
                </div>

                {canManage && (
                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleResetForm}
                      disabled={saving}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset
                    </Button>
                    <Button type="submit" isLoading={saving}>
                      Save Automation Settings
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </form>

          {/* Right Column: Effective Policy + Super Admin Consent + History */}
          <div className="space-y-6">
            {selectedLocationId && locData && (
              <Card>
                <CardHeader>
                  <CardTitle>Effective Location Policy</CardTitle>
                  <CardDescription>
                    Resolved runtime rules for {locData.locationName}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[#6B7280]">Source</span>
                    <Badge tone="neutral">
                      {locData.useOrganizationDefaults
                        ? 'Inherited from Business'
                        : 'Location Override'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#6B7280]">Effective Mode</span>
                    <span className="font-semibold text-[#17181C]">
                      {locData.effective.replyMode}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#6B7280]">Auto-Publish Eligible</span>
                    {locData.effective.autoPublishEligible ? (
                      <Badge tone="success">
                        <CheckCircle2 className="mr-1 h-3 w-3" />
                        Eligible (4–5★ Low-Risk)
                      </Badge>
                    ) : (
                      <Badge tone="warning">Blocked</Badge>
                    )}
                  </div>
                  {locData.effective.eligibilityBlockReason && (
                    <p className="rounded-md bg-[#FAFBFC] p-2 text-[11px] text-[#6B7280]">
                      {locData.effective.eligibilityBlockReason}
                    </p>
                  )}
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle>Automatic Publishing Consent</CardTitle>
                <CardDescription>
                  Explicit Super Admin authorization required before Auto-Pilot
                  can publish any reply.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] px-3 py-2">
                  <span className="text-xs font-medium text-[#374151]">
                    Consent Status
                  </span>
                  {activeConsentGranted ? (
                    <Badge tone="success">
                      <ShieldCheck className="mr-1 h-3 w-3" />
                      Granted
                    </Badge>
                  ) : (
                    <Badge tone="warning">
                      <AlertTriangle className="mr-1 h-3 w-3" />
                      Not Granted
                    </Badge>
                  )}
                </div>

                {isSuperAdmin ? (
                  activeConsentGranted ? (
                    <Button
                      variant="danger"
                      className="w-full"
                      isLoading={consentSaving}
                      onClick={() => void handleConsentAction(false)}
                    >
                      Revoke Auto-Publish Consent
                    </Button>
                  ) : (
                    <div className="space-y-3">
                      <label className="flex items-start gap-2 text-[11px] text-[#4B5563]">
                        <input
                          type="checkbox"
                          checked={consentConfirmed}
                          onChange={(e) =>
                            setConsentConfirmed(e.target.checked)
                          }
                          className="mt-0.5 h-3.5 w-3.5 accent-[#5E6AD2]"
                        />
                        <span>
                          I confirm that 4–5★ low-risk AI replies may be queued
                          for automatic publishing under this policy.
                        </span>
                      </label>
                      <Button
                        className="w-full"
                        isLoading={consentSaving}
                        disabled={!consentConfirmed}
                        onClick={() => void handleConsentAction(true)}
                      >
                        Grant Explicit Consent
                      </Button>
                    </div>
                  )
                ) : (
                  <p className="text-[11px] text-[#6B7280]">
                    Only the Super Admin can grant or revoke automatic
                    publishing consent.
                  </p>
                )}
              </CardContent>
            </Card>

            {canViewLogs && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-1.5">
                    <History className="h-4 w-4 text-[#6B7280]" />
                    Policy History
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {history.length === 0 ? (
                    <p className="text-xs text-[#6B7280]">
                      No policy changes recorded yet.
                    </p>
                  ) : (
                    history.slice(0, 8).map((item) => (
                      <div
                        key={item.id}
                        className="rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] p-2.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#17181C]">
                            {item.action}
                          </span>
                          <Badge tone="neutral">v{item.policyVersion}</Badge>
                        </div>
                        <p className="mt-0.5 text-[#6B7280]">
                          {item.actorAdmin?.name ??
                            item.actorUser?.name ??
                            'System'}{' '}
                          · {new Date(item.createdAt).toLocaleString()}
                        </p>
                        {item.reason && (
                          <p className="mt-1 text-[#4B5563]">{item.reason}</p>
                        )}
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
