import { useMemo } from 'react';
import {
  CheckSquare,
  Lock,
  RotateCcw,
  Sparkles,
  Square,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import type {
  ManagedAccountKind,
  PermissionCatalogModule,
  PermissionCatalogResponse,
  PermissionTemplateDefinition,
} from '../../types/api';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';

export function PermissionBuilderMatrix({
  catalog,
  accountKind,
  presetRole,
  activeTemplateId,
  onSelectTemplate,
  selectedPermissions,
  onChange,
  actorIsSuperAdmin,
  actorEffectivePermissions,
  disabled = false,
}: {
  catalog: PermissionCatalogResponse;
  accountKind: ManagedAccountKind;
  presetRole: string;
  activeTemplateId?: string;
  onSelectTemplate?: (template: PermissionTemplateDefinition) => void;
  selectedPermissions: string[];
  onChange: (next: string[]) => void;
  actorIsSuperAdmin: boolean;
  actorEffectivePermissions: string[];
  disabled?: boolean;
}) {
  const platformOnlySet = useMemo(
    () => new Set(catalog.platformOnlyKeys),
    [catalog.platformOnlyKeys],
  );
  const actorAuthoritySet = useMemo(
    () => new Set(actorEffectivePermissions),
    [actorEffectivePermissions],
  );
  const selectedSet = useMemo(
    () => new Set(selectedPermissions),
    [selectedPermissions],
  );

  const visibleTemplates = useMemo(
    () =>
      (catalog.templates ?? []).filter((t) => t.accountKind === accountKind),
    [catalog.templates, accountKind],
  );

  const presetPermissions = useMemo(() => {
    const raw =
      accountKind === 'PLATFORM_MANAGER'
        ? catalog.presets.platform[presetRole]
        : catalog.presets.business[presetRole];
    return raw ?? [];
  }, [accountKind, catalog.presets, presetRole]);

  const presetSet = useMemo(
    () => new Set(presetPermissions),
    [presetPermissions],
  );

  const isActionAllowedForActorAndKind = (key: string): boolean => {
    if (key === 'automation.emergency_stop') {
      return false;
    }
    if (accountKind === 'BUSINESS_USER' && platformOnlySet.has(key)) {
      return false;
    }
    if (!actorIsSuperAdmin && !actorAuthoritySet.has(key)) {
      return false;
    }
    return true;
  };

  const allSelectableKeys = useMemo(
    () =>
      catalog.modules.flatMap((m) =>
        m.actions
          .map((a) => a.key)
          .filter((key) => isActionAllowedForActorAndKind(key)),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [catalog.modules, accountKind, actorIsSuperAdmin, actorEffectivePermissions],
  );

  const implementedModules = useMemo(
    () => catalog.modules.filter((m) => m.implemented),
    [catalog.modules],
  );
  const plannedModules = useMemo(
    () => catalog.modules.filter((m) => !m.implemented),
    [catalog.modules],
  );

  const toggleKey = (key: string) => {
    if (disabled || !isActionAllowedForActorAndKind(key)) return;
    const next = new Set(selectedSet);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    onChange(Array.from(next));
  };

  const toggleModule = (actionKeys: string[]) => {
    if (disabled) return;
    const selectable = actionKeys.filter(isActionAllowedForActorAndKind);
    if (selectable.length === 0) return;
    const allSelected = selectable.every((k) => selectedSet.has(k));
    const next = new Set(selectedSet);
    if (allSelected) {
      for (const k of selectable) next.delete(k);
    } else {
      for (const k of selectable) next.add(k);
    }
    onChange(Array.from(next));
  };

  const handleSelectAll = () => {
    if (disabled) return;
    onChange(Array.from(new Set(allSelectableKeys)));
  };

  const handleDeselectAll = () => {
    if (disabled) return;
    onChange([]);
  };

  const handleResetToPreset = () => {
    if (disabled) return;
    onChange(presetPermissions.filter(isActionAllowedForActorAndKind));
  };

  const addedOverPreset = selectedPermissions.filter(
    (k) => !presetSet.has(k),
  ).length;
  const removedFromPreset = presetPermissions.filter(
    (k) => isActionAllowedForActorAndKind(k) && !selectedSet.has(k),
  ).length;

  const renderModuleCard = (mod: PermissionCatalogModule) => {
    const selectableKeys = mod.actions
      .map((a) => a.key)
      .filter(isActionAllowedForActorAndKind);
    const selectedInModule = mod.actions.filter((a) =>
      selectedSet.has(a.key),
    ).length;
    const allModSelected =
      selectableKeys.length > 0 &&
      selectableKeys.every((k) => selectedSet.has(k));

    return (
      <div
        key={mod.module}
        className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-3.5"
      >
        <div>
          <div className="flex items-start justify-between gap-2 border-b border-[#F1EFE9] pb-2.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h4 className="text-xs font-semibold text-[#17181C]">
                  {mod.label}
                </h4>
                {mod.implemented ? (
                  <span className="rounded bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-medium text-[#047857]">
                    Active module
                  </span>
                ) : (
                  <span className="rounded bg-[#F3F4F6] px-1.5 py-0.5 text-[10px] font-medium text-[#6B7280]">
                    Planned module
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[#6B7280]">
                {mod.description}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-[11px] font-medium text-[#6B7280]">
                {selectedInModule}/{mod.actions.length}
              </span>
              {selectableKeys.length > 0 && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    toggleModule(mod.actions.map((a) => a.key))
                  }
                  className="rounded border border-[#DEDAD2] px-2 py-0.5 text-[11px] font-medium text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-50"
                >
                  {allModSelected ? 'Clear' : 'All'}
                </button>
              )}
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {mod.actions.map((act) => {
              const checked = selectedSet.has(act.key);
              const allowed = isActionAllowedForActorAndKind(act.key);
              const isPlatformOnlyBlocked =
                accountKind === 'BUSINESS_USER' &&
                platformOnlySet.has(act.key);

              return (
                <label
                  key={act.key}
                  title={
                    isPlatformOnlyBlocked
                      ? 'Platform control-plane only'
                      : !allowed
                        ? 'Exceeds your own assigned permissions'
                        : act.key
                  }
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors',
                    !allowed || disabled
                      ? 'cursor-not-allowed border-[#ECEEF1] bg-[#F9F8F5] text-[#9CA3AF]'
                      : checked
                        ? 'cursor-pointer border-[#5E6AD2]/45 bg-[#EEF0FF] font-medium text-[#5E6AD2]'
                        : 'cursor-pointer border-[#E5E7EB] bg-white text-[#374151] hover:bg-[#F7F8FA]',
                  )}
                >
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-[#5E6AD2]"
                    checked={checked}
                    disabled={disabled || !allowed}
                    onChange={() => toggleKey(act.key)}
                  />
                  <span>{act.label}</span>
                  {!allowed && <Lock className="h-3 w-3 opacity-60" />}
                </label>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const capabilitySections = useMemo(
    () => [
      {
        title: 'Review Management',
        keys: [
          'reviews.view',
          'reviews.reply',
          'reviews.edit_reply',
          'reviews.delete_reply',
        ],
      },
      {
        title: 'AI Reply Assistant',
        keys: ['ai.view', 'ai.generate', 'ai.edit_draft', 'ai.use'],
      },
      { title: 'Approval Queue', keys: ['reviews.approve'] },
      { title: 'Reply Publishing', keys: ['reviews.publish'] },
      {
        title: 'Automation Settings',
        keys: ['automation.view', 'automation.manage', 'automation.emergency_stop'],
      },
      { title: 'Publishing History', keys: ['automation.view_logs'] },
      {
        title: 'Activity and Audit Logs',
        keys: ['reports.view', 'reports.generate', 'reports.export'],
      },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-[#17181C]">
            Module 7 &amp; Operations Capability Summary
          </span>
          <span className="text-[11px] text-[#6B7280]">
            Super Admin-only controls cannot be delegated
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {capabilitySections.map((sec) => {
            const activeCount = sec.keys.filter((k) => selectedSet.has(k)).length;
            return (
              <div
                key={sec.title}
                className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs"
              >
                <span className="font-medium text-[#374151]">{sec.title}</span>
                <Badge tone={activeCount > 0 ? 'primary' : 'neutral'}>
                  {activeCount}/{sec.keys.length}
                </Badge>
              </div>
            );
          })}
        </div>
      </div>

      {/* Reusable Permission Templates */}
      {visibleTemplates.length > 0 && onSelectTemplate && (
        <div className="space-y-2 rounded-xl border border-[#E5E7EB] bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17181C]">
              <Sparkles className="h-3.5 w-3.5 text-[#5E6AD2]" />
              Permission Presets & Templates
            </span>
            <span className="text-[11px] text-[#6B7280]">
              Populates editable module selections bounded by your own authority
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {visibleTemplates.map((tpl) => {
              const isSelected = activeTemplateId === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  disabled={disabled}
                  title={tpl.description}
                  onClick={() => onSelectTemplate(tpl)}
                  className={cn(
                    'rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                    isSelected
                      ? 'border-[#5E6AD2] bg-[#5E6AD2] text-white'
                      : 'border-[#DEDAD2] bg-[#FAFBFC] text-[#374151] hover:border-[#5E6AD2]/40 hover:bg-[#EEF0FF]',
                    disabled && 'cursor-not-allowed opacity-60',
                  )}
                >
                  {tpl.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Toolbar + Summary */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#17181C]">
              Custom Permission Matrix
            </span>
            <Badge tone="info">
              {selectedPermissions.length} / {allSelectableKeys.length} granted
            </Badge>
            {addedOverPreset > 0 && (
              <Badge tone="success">+{addedOverPreset} added</Badge>
            )}
            {removedFromPreset > 0 && (
              <Badge tone="warning">-{removedFromPreset} removed</Badge>
            )}
          </div>
          <p className="text-[11px] text-[#6B7280]">
            Role presets populate baseline access. Individual selections override
            any module action before saving.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={handleSelectAll}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            Select all
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={handleDeselectAll}
          >
            <Square className="h-3.5 w-3.5" />
            Deselect all
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={handleResetToPreset}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset preset
          </Button>
        </div>
      </div>

      {/* Currently Implemented Modules */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#5E6AD2]">
          Enforced Active Modules ({implementedModules.length})
        </p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {implementedModules.map(renderModuleCard)}
        </div>
      </div>

      {/* Planned Future Modules */}
      {plannedModules.length > 0 && (
        <div className="space-y-2 pt-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
            Planned Future Modules ({plannedModules.length}) — Stored Now,
            Enforced Upon Rollout
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {plannedModules.map(renderModuleCard)}
          </div>
        </div>
      )}
    </div>
  );
}
