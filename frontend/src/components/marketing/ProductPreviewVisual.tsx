import { useState } from 'react';
import {
  Activity,
  Briefcase,
  CheckCircle2,
  Database,
  KeyRound,
  Layers,
  Lock,
  MapPin,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

type PreviewTabId = 'overview' | 'locations' | 'reviews' | 'agency';

interface PreviewTab {
  id: PreviewTabId;
  label: string;
  routePath: string;
  title: string;
  description: string;
  modules: Array<{ name: string; badge: string; detail: string; soon?: boolean }>;
}

const previewTabs: PreviewTab[] = [
  {
    id: 'overview',
    label: 'Workspace Overview',
    routePath: '/dashboard',
    title: 'Multi-Tenant Command Center',
    description:
      'Monitors OAuth connections, imported GBP accounts, location counts, and usage quotas stored in PostgreSQL.',
    modules: [
      {
        name: 'OAuth 2.0 Credential Vault',
        badge: 'AES-256-GCM',
        detail: 'Encrypted tokens per workspace with refresh & instant revoke.',
      },
      {
        name: 'BullMQ Background Sync Engine',
        badge: 'Redis Queue',
        detail: 'Deduplicates active jobs, respects Retry-After, and recovers stale runs.',
      },
      {
        name: '30-Day Retention Compliance Audit',
        badge: 'Policy Enforced',
        detail: 'Tracks 30-day cached content expiry and clean purge workflows.',
      },
    ],
  },
  {
    id: 'locations',
    label: 'Locations & Sync',
    routePath: '/locations',
    title: 'Authorized GBP Accounts & Store Profiles',
    description:
      'Imports authorized Google accounts, business locations, hours, categories, media, posts, and daily metrics.',
    modules: [
      {
        name: 'Account Management API v1',
        badge: 'Implemented',
        detail: 'Retrieves authorized accounts once Google project quota is approved.',
      },
      {
        name: 'Business Information, Media & Posts',
        badge: 'Implemented',
        detail: 'Caches storefront metadata with explicit 30-day expiry tracking.',
      },
      {
        name: 'Per-Location Team & Client Access',
        badge: 'Role Scoped',
        detail: 'Limits MANAGER, STAFF, and client users to assigned locations only.',
      },
    ],
  },
  {
    id: 'reviews',
    label: 'Reviews & Replies',
    routePath: '/reviews',
    title: 'Customer Review Sync & Reply Governance',
    description:
      'Filters synced customer reviews by rating or unanswered status and enforces explicit consent before publishing replies.',
    modules: [
      {
        name: 'Customer Review Synchronization',
        badge: 'Implemented',
        detail: 'Paginated PostgreSQL review store with rating and keyword search.',
      },
      {
        name: 'Human-Confirmed Reply Publishing',
        badge: 'Explicit Consent',
        detail: 'Records publisher user ID, consent timestamp, and ReviewAudit log.',
      },
      {
        name: 'AI Reply Draft Generation',
        badge: 'Coming Soon',
        detail: 'Automated Gemini reply drafting is staged for an upcoming release.',
        soon: true,
      },
    ],
  },
  {
    id: 'agency',
    label: 'Clients & Access',
    routePath: '/clients',
    title: 'Business & Agency Client Portals',
    description:
      'Operates in self-service BUSINESS mode or multi-client AGENCY mode with single-use client invitations and offboarding.',
    modules: [
      {
        name: 'Dual Workspace Model',
        badge: 'BUSINESS / AGENCY',
        detail: 'Create dedicated client records with scoped organization memberships.',
      },
      {
        name: 'Client Invitations & Permissions',
        badge: 'Single-Use Tokens',
        detail: 'Fine-grained view, sync, draft, publish, and OAuth permissions.',
      },
      {
        name: 'Client Offboarding & Data Purge',
        badge: '7-Business-Day SLA',
        detail: 'Revokes OAuth tokens and scrubs cached GBP records on disconnect.',
      },
    ],
  },
];

export function ProductPreviewVisual({ compact = false }: { compact?: boolean }) {
  const [activeId, setActiveId] = useState<PreviewTabId>('overview');
  const activeTab =
    previewTabs.find((t) => t.id === activeId) ?? previewTabs[0];

  return (
    <div className="overflow-hidden rounded-2xl border border-[#DFDCD4] bg-white shadow-xl shadow-[#16181D]/6">
      {/* Browser Top Chrome */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E4DE] bg-[#FAF9F6] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#D6D3CB]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#D6D3CB]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#0F766E]" />
          <span className="ml-2 rounded-md border border-[#E6E4DE] bg-white px-2.5 py-0.5 font-mono text-[11px] text-[#646973]">
            meridian.app{activeTab.routePath}
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#047857] ring-1 ring-[#A7F3D0]">
          <ShieldCheck className="h-3 w-3" />
          Verified Module Map
        </span>
      </div>

      {/* App Shell Composition (Dark Charcoal Mini Sidebar + Light Main Canvas matching real TenantShell) */}
      <div className="grid lg:grid-cols-12">
        {!compact && (
          <aside className="hidden flex-col justify-between bg-[#16181D] p-4 text-[#F4F3EF] lg:col-span-4 lg:flex">
            <div>
              <div className="flex items-center gap-2 border-b border-[#262932] pb-3">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0F766E] text-xs font-bold text-white">
                  M
                </span>
                <span className="text-xs font-semibold tracking-tight">
                  Workspace Shell
                </span>
              </div>
              <div className="mt-4 space-y-1">
                {[
                  { icon: Activity, label: 'Dashboard', id: 'overview' as const },
                  { icon: MapPin, label: 'Locations', id: 'locations' as const },
                  {
                    icon: MessageSquareText,
                    label: 'Reviews',
                    id: 'reviews' as const,
                  },
                  {
                    icon: Briefcase,
                    label: 'Clients & Access',
                    id: 'agency' as const,
                  },
                ].map((nav) => {
                  const Icon = nav.icon;
                  const current = activeId === nav.id;
                  return (
                    <button
                      key={nav.label}
                      type="button"
                      onClick={() => setActiveId(nav.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                        current
                          ? 'bg-[#0F766E] text-white'
                          : 'text-[#B5BAC4] hover:bg-[#21242C] hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{nav.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-6 rounded-xl border border-[#2A2E38] bg-[#1E2128] p-3 text-[11px] text-[#B5BAC4]">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <Lock className="h-3.5 w-3.5 text-[#34D399]" />
                <span>PostgreSQL Isolation</span>
              </div>
              <p className="mt-1 leading-relaxed text-[#9CA3AF]">
                No dummy data or cross-tenant leaks. Queries filter strictly by
                organization and assignment.
              </p>
            </div>
          </aside>
        )}

        <div className={`${compact ? 'lg:col-span-12' : 'lg:col-span-8'} bg-[#F7F6F2]`}>
          {/* Route Switcher Tabs */}
          <div
            role="tablist"
            aria-label="Product module preview"
            className="flex flex-wrap gap-1.5 border-b border-[#E6E4DE] bg-white px-4 py-2.5"
          >
            {previewTabs.map((tab) => {
              const isSelected = tab.id === activeId;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveId(tab.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    isSelected
                      ? 'bg-[#16181D] text-white'
                      : 'text-[#646973] hover:bg-[#F7F6F2] hover:text-[#16181D]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className={compact ? 'p-4 sm:p-5' : 'p-5 sm:p-6'}>
            <div className="rounded-xl border border-[#E6E4DE] bg-white p-4 shadow-2xs sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#16181D] sm:text-base">
                    {activeTab.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#646973]">
                    {activeTab.description}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-md border border-[#E6E4DE] bg-[#FAF9F6] px-2 py-1 text-[10px] font-semibold text-[#16181D]">
                  <Database className="h-3 w-3 text-[#0F766E]" />
                  Real Schema
                </span>
              </div>

              {/* Clean Structural Slots (No Fake Figures) */}
              <div className="mt-4 grid grid-cols-3 gap-2.5">
                {[
                  { icon: KeyRound, label: 'OAuth Layer' },
                  { icon: RefreshCw, label: 'BullMQ Sync' },
                  { icon: Layers, label: 'Tenant Cache' },
                ].map((slot) => {
                  const Icon = slot.icon;
                  return (
                    <div
                      key={slot.label}
                      className="rounded-lg border border-[#EFECE6] bg-[#FAF9F6] p-2.5"
                    >
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#4B5563]">
                        <Icon className="h-3 w-3 text-[#0F766E]" />
                        <span>{slot.label}</span>
                      </div>
                      <div className="mt-2 h-1.5 w-4/5 rounded-full bg-[#E6E4DE]" />
                      <div className="mt-1.5 h-1.5 w-1/2 rounded-full bg-[#EFECE6]" />
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 space-y-2">
                {activeTab.modules.map((mod) => (
                  <div
                    key={mod.name}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#EFECE6] bg-[#FAF9F6] px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <CheckCircle2
                          className={`h-3.5 w-3.5 shrink-0 ${
                            mod.soon ? 'text-[#D97706]' : 'text-[#0F766E]'
                          }`}
                        />
                        <p className="text-xs font-semibold text-[#16181D]">
                          {mod.name}
                        </p>
                      </div>
                      <p className="mt-0.5 pl-5 text-[11px] text-[#646973]">
                        {mod.detail}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                        mod.soon
                          ? 'bg-[#FFFBEB] text-[#B45309] ring-1 ring-[#FDE68A]'
                          : 'bg-white text-[#16181D] ring-1 ring-[#E6E4DE]'
                      }`}
                    >
                      {mod.badge}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
