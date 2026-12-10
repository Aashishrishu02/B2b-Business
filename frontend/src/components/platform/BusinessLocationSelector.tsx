import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckSquare,
  MapPin,
  Search,
  Square,
} from 'lucide-react';
import { extractApiError } from '../../api/errors';
import { platformApiService } from '../../api/platform.api';
import { cn } from '../../lib/cn';
import type {
  AssignableLocationItem,
  BusinessLocationAssignmentInput,
  LocationAccessMode,
  ManagedAccountKind,
  PlatformOrganizationItem,
} from '../../types/api';
import { Badge } from '../ui/Badge';
import { LoadingState } from '../ui/LoadingState';

export function BusinessLocationSelector({
  accountKind,
  businesses,
  value,
  onChange,
  disabled = false,
}: {
  accountKind: ManagedAccountKind;
  businesses: PlatformOrganizationItem[];
  value: BusinessLocationAssignmentInput[];
  onChange: (next: BusinessLocationAssignmentInput[]) => void;
  disabled?: boolean;
}) {
  const [businessQuery, setBusinessQuery] = useState('');
  const [locationQueries, setLocationQueries] = useState<
    Record<string, string>
  >({});
  const [locationsByOrg, setLocationsByOrg] = useState<
    Record<string, AssignableLocationItem[]>
  >({});
  const requestedOrgIds = useRef(new Set<string>());
  const [errorByOrg, setErrorByOrg] = useState<Record<string, string>>({});

  const assignmentMap = useMemo(
    () => new Map(value.map((item) => [item.organizationId, item])),
    [value],
  );

  // Lazy-fetch locations whenever a checked BUSINESS_USER business switches to SELECTED_LOCATIONS
  useEffect(() => {
    if (accountKind !== 'BUSINESS_USER') return;
    for (const item of value) {
      if (
        item.locationAccessMode === 'SELECTED_LOCATIONS' &&
        !locationsByOrg[item.organizationId] &&
        !requestedOrgIds.current.has(item.organizationId)
      ) {
        const orgId = item.organizationId;
        requestedOrgIds.current.add(orgId);
        platformApiService
          .listAssignableLocations(orgId)
          .then((locs) => {
            setLocationsByOrg((prev) => ({ ...prev, [orgId]: locs }));
          })
          .catch((err) => {
            setErrorByOrg((prev) => ({
              ...prev,
              [orgId]: extractApiError(err).message,
            }));
          });
      }
    }
  }, [accountKind, locationsByOrg, value]);

  const filteredBusinesses = useMemo(() => {
    const q = businessQuery.trim().toLowerCase();
    if (!q) return businesses;
    return businesses.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.slug.toLowerCase().includes(q) ||
        (b.city ?? '').toLowerCase().includes(q),
    );
  }, [businesses, businessQuery]);

  const toggleBusiness = (orgId: string) => {
    if (disabled) return;
    if (assignmentMap.has(orgId)) {
      onChange(value.filter((v) => v.organizationId !== orgId));
    } else {
      onChange([
        ...value,
        {
          organizationId: orgId,
          locationAccessMode: 'ALL_LOCATIONS',
          locationIds: [],
        },
      ]);
    }
  };

  const setBusinessMode = (orgId: string, mode: LocationAccessMode) => {
    if (disabled) return;
    onChange(
      value.map((v) =>
        v.organizationId === orgId
          ? {
              ...v,
              locationAccessMode: mode,
              locationIds: mode === 'ALL_LOCATIONS' ? [] : v.locationIds,
            }
          : v,
      ),
    );
  };

  const toggleLocation = (orgId: string, locationId: string) => {
    if (disabled) return;
    onChange(
      value.map((v) => {
        if (v.organizationId !== orgId) return v;
        const exists = v.locationIds.includes(locationId);
        return {
          ...v,
          locationIds: exists
            ? v.locationIds.filter((id) => id !== locationId)
            : [...v.locationIds, locationId],
        };
      }),
    );
  };

  const setAllLocationsForOrg = (orgId: string, locationIds: string[]) => {
    if (disabled) return;
    onChange(
      value.map((v) =>
        v.organizationId === orgId ? { ...v, locationIds } : v,
      ),
    );
  };

  const selectAllVisibleBusinesses = () => {
    if (disabled) return;
    const next = [...value];
    for (const b of filteredBusinesses) {
      if (!assignmentMap.has(b.id)) {
        next.push({
          organizationId: b.id,
          locationAccessMode: 'ALL_LOCATIONS',
          locationIds: [],
        });
      }
    }
    onChange(next);
  };

  const clearAllBusinesses = () => {
    if (disabled) return;
    onChange([]);
  };

  return (
    <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-3.5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17181C]">
              <Building2 className="h-3.5 w-3.5 text-[#5E6AD2]" />
              Business & Location Assignments ({value.length} business
              {value.length === 1 ? '' : 'es'})
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#6B7280]">
            {accountKind === 'BUSINESS_USER'
              ? 'Assign businesses and configure All Locations (including newly synced) or Selected Locations per business.'
              : 'Platform Managers access only the explicitly assigned client businesses below (0 businesses = deny all).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[#9CA3AF]" />
            <input
              type="search"
              placeholder="Filter businesses..."
              value={businessQuery}
              onChange={(e) => setBusinessQuery(e.target.value)}
              className="h-8 w-44 rounded-lg border border-[#DEDAD2] bg-white pr-2.5 pl-8 text-xs text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={disabled || filteredBusinesses.length === 0}
            onClick={selectAllVisibleBusinesses}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#DEDAD2] bg-white px-2.5 text-[11px] font-medium text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-50"
          >
            <CheckSquare className="h-3 w-3" />
            All
          </button>
          <button
            type="button"
            disabled={disabled || value.length === 0}
            onClick={clearAllBusinesses}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#DEDAD2] bg-white px-2.5 text-[11px] font-medium text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-50"
          >
            <Square className="h-3 w-3" />
            Clear
          </button>
        </div>
      </div>

      {filteredBusinesses.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[#DEDAD2] bg-white px-3 py-4 text-center text-xs text-[#6B7280]">
          No authorized businesses match "{businessQuery}".
        </p>
      ) : (
        <div className="max-h-72 space-y-2 overflow-y-auto pr-0.5">
          {filteredBusinesses.map((biz) => {
            const current = assignmentMap.get(biz.id);
            const selected = Boolean(current);
            const orgLocations = locationsByOrg[biz.id] ?? [];
            const orgLoading = !locationsByOrg[biz.id] && !errorByOrg[biz.id];
            const orgError = errorByOrg[biz.id];
            const locFilter = (locationQueries[biz.id] ?? '')
              .trim()
              .toLowerCase();
            const filteredLocations = locFilter
              ? orgLocations.filter(
                  (l) =>
                    l.name.toLowerCase().includes(locFilter) ||
                    (l.address ?? '').toLowerCase().includes(locFilter),
                )
              : orgLocations;

            return (
              <div
                key={biz.id}
                className={cn(
                  'rounded-lg border bg-white p-2.5 transition-colors',
                  selected
                    ? 'border-[#5E6AD2]/45 ring-1 ring-[#5E6AD2]/10'
                    : 'border-[#E5E7EB]',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex min-w-0 cursor-pointer items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={disabled}
                      onChange={() => toggleBusiness(biz.id)}
                      className="h-3.5 w-3.5 accent-[#5E6AD2]"
                    />
                    <span className="truncate font-semibold text-[#17181C]">
                      {biz.name}
                    </span>
                    {biz.city && (
                      <span className="truncate text-[11px] text-[#6B7280]">
                        · {biz.city}
                      </span>
                    )}
                  </label>

                  <div className="flex items-center gap-1.5">
                    {selected && accountKind === 'BUSINESS_USER' && current && (
                      <Badge
                        tone={
                          current.locationAccessMode === 'SELECTED_LOCATIONS'
                            ? current.locationIds.length === 0
                              ? 'warning'
                              : 'info'
                            : 'success'
                        }
                      >
                        {current.locationAccessMode === 'ALL_LOCATIONS'
                          ? 'All Locations'
                          : `${current.locationIds.length} Location(s)`}
                      </Badge>
                    )}
                    <Badge tone="neutral">{biz.status}</Badge>
                  </div>
                </div>

                {selected && accountKind === 'BUSINESS_USER' && current && (
                  <div className="mt-2.5 space-y-2 border-t border-[#F1EFE9] pt-2.5 pl-5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="font-medium text-[#6B7280]">
                        Location Scope:
                      </span>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => setBusinessMode(biz.id, 'ALL_LOCATIONS')}
                        className={cn(
                          'rounded-md border px-2 py-1 font-medium transition-colors',
                          current.locationAccessMode === 'ALL_LOCATIONS'
                            ? 'border-[#5E6AD2] bg-[#5E6AD2] text-white'
                            : 'border-[#DEDAD2] bg-[#FAFBFC] text-[#374151] hover:bg-[#F3F1EC]',
                        )}
                      >
                        All Locations (incl. newly synced)
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          setBusinessMode(biz.id, 'SELECTED_LOCATIONS')
                        }
                        className={cn(
                          'rounded-md border px-2 py-1 font-medium transition-colors',
                          current.locationAccessMode === 'SELECTED_LOCATIONS'
                            ? 'border-[#5E6AD2] bg-[#5E6AD2] text-white'
                            : 'border-[#DEDAD2] bg-[#FAFBFC] text-[#374151] hover:bg-[#F3F1EC]',
                        )}
                      >
                        Selected Locations Only
                      </button>
                    </div>

                    {current.locationAccessMode === 'SELECTED_LOCATIONS' && (
                      <div className="space-y-2 rounded-lg border border-[#ECEEF1] bg-[#FAFBFC] p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="relative flex-1 min-w-[160px]">
                            <Search className="pointer-events-none absolute top-2 left-2.5 h-3 w-3 text-[#9CA3AF]" />
                            <input
                              type="search"
                              placeholder="Search business locations..."
                              value={locationQueries[biz.id] ?? ''}
                              onChange={(e) =>
                                setLocationQueries((prev) => ({
                                  ...prev,
                                  [biz.id]: e.target.value,
                                }))
                              }
                              className="h-7 w-full rounded border border-[#DEDAD2] bg-white pr-2 pl-7 text-[11px] text-[#17181C]"
                            />
                          </div>
                          {orgLocations.length > 0 && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() =>
                                  setAllLocationsForOrg(
                                    biz.id,
                                    orgLocations.map((l) => l.id),
                                  )
                                }
                                className="rounded border border-[#DEDAD2] bg-white px-2 py-0.5 text-[11px] font-medium text-[#374151] hover:bg-[#F3F1EC]"
                              >
                                Select all ({orgLocations.length})
                              </button>
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() =>
                                  setAllLocationsForOrg(biz.id, [])
                                }
                                className="rounded border border-[#DEDAD2] bg-white px-2 py-0.5 text-[11px] font-medium text-[#374151] hover:bg-[#F3F1EC]"
                              >
                                Clear
                              </button>
                            </div>
                          )}
                        </div>

                        {orgLoading ? (
                          <LoadingState label="Loading business locations..." />
                        ) : orgError ? (
                          <p className="text-[11px] text-[#DC2626]">
                            {orgError}
                          </p>
                        ) : orgLocations.length === 0 ? (
                          <p className="text-[11px] text-[#6B7280]">
                            No GBP locations have been synced for {biz.name}{' '}
                            yet. Newly synced locations will remain hidden in
                            Selected Locations Only mode until assigned.
                          </p>
                        ) : (
                          <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                            {filteredLocations.map((loc) => {
                              const locChecked = current.locationIds.includes(
                                loc.id,
                              );
                              return (
                                <label
                                  key={loc.id}
                                  className={cn(
                                    'flex cursor-pointer items-start gap-2 rounded border p-2 text-[11px]',
                                    locChecked
                                      ? 'border-[#5E6AD2]/45 bg-[#EEF0FF] text-[#5E6AD2]'
                                      : 'border-[#E5E7EB] bg-white text-[#374151]',
                                  )}
                                >
                                  <input
                                    type="checkbox"
                                    checked={locChecked}
                                    disabled={disabled}
                                    onChange={() =>
                                      toggleLocation(biz.id, loc.id)
                                    }
                                    className="mt-0.5 h-3.5 w-3.5 accent-[#5E6AD2]"
                                  />
                                  <span className="min-w-0">
                                    <span className="flex items-center gap-1 font-medium">
                                      <MapPin className="h-3 w-3 shrink-0" />
                                      <span className="truncate">
                                        {loc.name}
                                      </span>
                                    </span>
                                    {loc.address && (
                                      <span className="mt-0.5 block truncate text-[10px] text-[#6B7280]">
                                        {loc.address}
                                      </span>
                                    )}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}

                        {current.locationIds.length === 0 && (
                          <div className="flex items-start gap-1.5 rounded border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1.5 text-[11px] text-[#92400E]">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>
                              Zero locations selected: user is restricted from
                              all locations in {biz.name} (and future newly
                              synced locations) until explicit locations are
                              chosen.
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
