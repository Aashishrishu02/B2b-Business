import { OrganizationRole, PlatformRole } from '../../generated/prisma/enums.js';

export const PERMISSION_KEYS = {
  NOTIFICATIONS_VIEW: 'notifications.view_own',
  NOTIFICATIONS_PREFERENCES: 'notifications.manage_own_preferences',
  NOTIFICATIONS_BUSINESS: 'notifications.view_business',
  NOTIFICATIONS_TEAM: 'notifications.manage_team',
  NOTIFICATIONS_SYSTEM: 'notifications.view_system',
  NOTIFICATIONS_POLICIES: 'notifications.manage_policies',
  // Dashboard
  DASHBOARD_VIEW: 'dashboard.view',

  // Businesses
  BUSINESSES_VIEW: 'businesses.view',
  BUSINESSES_CREATE: 'businesses.create',
  BUSINESSES_EDIT: 'businesses.edit',
  BUSINESSES_DEACTIVATE: 'businesses.deactivate',

  // Locations
  LOCATIONS_VIEW: 'locations.view',
  LOCATIONS_ADD: 'locations.add',
  LOCATIONS_EDIT: 'locations.edit',
  LOCATIONS_MANAGE_CONNECTIONS: 'locations.manage_connections',

  // Reviews
  REVIEWS_VIEW: 'reviews.view',
  REVIEWS_REPLY: 'reviews.reply',
  REVIEWS_EDIT_REPLY: 'reviews.edit_reply',
  REVIEWS_DELETE_REPLY: 'reviews.delete_reply',
  REVIEWS_APPROVE: 'reviews.approve',
  REVIEWS_PUBLISH: 'reviews.publish',

  // Automation & Auto-Pilot
  AUTOMATION_VIEW: 'automation.view',
  AUTOMATION_MANAGE: 'automation.manage',
  AUTOMATION_VIEW_LOGS: 'automation.view_logs',
  AUTOMATION_EMERGENCY_STOP: 'automation.emergency_stop',

  // AI
  AI_VIEW: 'ai.view',
  AI_GENERATE: 'ai.generate',
  AI_EDIT_DRAFT: 'ai.edit_draft',
  AI_USE: 'ai.use',

  // Posts
  POSTS_VIEW: 'posts.view',
  POSTS_AI: 'posts.generate_ai',
  POSTS_IMAGES: 'posts.generate_images',
  POSTS_APPROVE: 'posts.approve',
  POSTS_SCHEDULE: 'posts.schedule',
  POSTS_AUTO: 'posts.manage_auto',
  POSTS_CREATE: 'posts.create',
  POSTS_EDIT: 'posts.edit',
  POSTS_PUBLISH: 'posts.publish',
  POSTS_DELETE: 'posts.delete',

  // Media
  MEDIA_VIEW: 'media.view',
  MEDIA_EDIT: 'media.edit',
  MEDIA_DOWNLOAD: 'media.download',
  MEDIA_AI: 'media.generate_ai',
  MEDIA_BRAND: 'media.manage_brand',
  MEDIA_SYNC: 'media.sync',
  MEDIA_PUBLISH: 'media.publish',
  MEDIA_UPLOAD: 'media.upload',
  MEDIA_DELETE: 'media.delete',

  // Analytics
  ANALYTICS_VIEW: 'analytics.view',
  ANALYTICS_GOOGLE: 'analytics.google',
  ANALYTICS_COMPARE: 'analytics.compare',
  ANALYTICS_AI_USAGE: 'analytics.ai_usage',
  ANALYTICS_TEAM: 'analytics.team',
  ANALYTICS_INSIGHTS: 'analytics.insights',
  ANALYTICS_EXPORT: 'analytics.export',

  // Search Console
  SEARCH_CONSOLE_VIEW: 'search_console.view',
  SEARCH_CONSOLE_MANAGE: 'search_console.manage',

  // Instagram
  INSTAGRAM_VIEW: 'instagram.view',
  INSTAGRAM_MANAGE: 'instagram.manage',

  // Ranking
  RANKING_VIEW: 'ranking.view',
  RANKING_MANAGE_KEYWORDS: 'ranking.manage_keywords',
  RANKING_EXPORT: 'ranking.export',

  // Reports
  REPORTS_VIEW: 'reports.view',
  REPORTS_GENERATE: 'reports.generate',
  REPORTS_EXPORT: 'reports.export',

  // Billing
  BILLING_VIEW_SUBSCRIPTION: 'billing.view_subscription',
  BILLING_VIEW_INVOICES: 'billing.view_invoices',
  BILLING_MANAGE_SUBSCRIPTION: 'billing.manage_subscription',

  // Team
  TEAM_VIEW: 'team.view',
  TEAM_CREATE: 'team.create',
  TEAM_EDIT_PERMISSIONS: 'team.edit_permissions',

  // Settings
  SETTINGS_VIEW: 'settings.view',
  SETTINGS_EDIT: 'settings.edit',
} as const;

export type PermissionKey =
  (typeof PERMISSION_KEYS)[keyof typeof PERMISSION_KEYS];

export const ALL_PERMISSION_KEYS: readonly PermissionKey[] =
  Object.values(PERMISSION_KEYS);

export const VALID_PERMISSION_SET = new Set<string>(ALL_PERMISSION_KEYS);

/**
 * Permissions that belong solely to the Platform Control Plane and can NEVER
 * be granted to tenant business accounts (`UserPermissionGrant`).
 */
export const PLATFORM_ONLY_PERMISSIONS = new Set<PermissionKey>([
 PERMISSION_KEYS.NOTIFICATIONS_SYSTEM, PERMISSION_KEYS.NOTIFICATIONS_POLICIES,
  PERMISSION_KEYS.BUSINESSES_CREATE,
  PERMISSION_KEYS.BUSINESSES_DEACTIVATE,
  PERMISSION_KEYS.AUTOMATION_EMERGENCY_STOP,
]);

export interface PermissionCatalogModule {
  module: string;
  label: string;
  description: string;
  implemented: boolean;
  actions: Array<{
    key: PermissionKey;
    action: string;
    label: string;
    platformOnly?: boolean;
  }>;
}

export const PERMISSION_CATALOG: readonly PermissionCatalogModule[] = [
 { module: 'notifications', label: 'Notifications', description: 'Notification access and policies', implemented: true, actions: [
 {key:PERMISSION_KEYS.NOTIFICATIONS_VIEW,action:'view_own',label:'View own notifications'},
 {key:PERMISSION_KEYS.NOTIFICATIONS_PREFERENCES,action:'manage_own_preferences',label:'Manage own preferences'},
 {key:PERMISSION_KEYS.NOTIFICATIONS_BUSINESS,action:'view_business',label:'View authorized business alerts'},
 {key:PERMISSION_KEYS.NOTIFICATIONS_TEAM,action:'manage_team',label:'Manage team notification settings'},
 {key:PERMISSION_KEYS.NOTIFICATIONS_SYSTEM,action:'view_system',label:'View system notifications',platformOnly:true},
 {key:PERMISSION_KEYS.NOTIFICATIONS_POLICIES,action:'manage_policies',label:'Manage notification policies',platformOnly:true},
 ]},
  {
    module: 'dashboard',
    label: 'Dashboard',
    description: 'Overview metrics and summary telemetry',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.DASHBOARD_VIEW, action: 'view', label: 'View dashboard' },
    ],
  },
  {
    module: 'businesses',
    label: 'Businesses',
    description: 'Business profiles and lifecycle status',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.BUSINESSES_VIEW, action: 'view', label: 'View businesses' },
      {
        key: PERMISSION_KEYS.BUSINESSES_CREATE,
        action: 'create',
        label: 'Create businesses',
        platformOnly: true,
      },
      { key: PERMISSION_KEYS.BUSINESSES_EDIT, action: 'edit', label: 'Edit businesses' },
      {
        key: PERMISSION_KEYS.BUSINESSES_DEACTIVATE,
        action: 'deactivate',
        label: 'Deactivate businesses',
        platformOnly: true,
      },
    ],
  },
  {
    module: 'locations',
    label: 'Locations',
    description: 'GBP locations and Google OAuth account links',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.LOCATIONS_VIEW, action: 'view', label: 'View locations' },
      { key: PERMISSION_KEYS.LOCATIONS_ADD, action: 'add', label: 'Add / sync locations' },
      { key: PERMISSION_KEYS.LOCATIONS_EDIT, action: 'edit', label: 'Edit locations' },
      {
        key: PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
        action: 'manage_connections',
        label: 'Manage Google account connections',
      },
    ],
  },
  {
    module: 'reviews',
    label: 'Reviews',
    description: 'Customer reviews and owner replies',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.REVIEWS_VIEW, action: 'view', label: 'View reviews' },
      { key: PERMISSION_KEYS.REVIEWS_REPLY, action: 'reply', label: 'Reply to reviews' },
      { key: PERMISSION_KEYS.REVIEWS_EDIT_REPLY, action: 'edit_reply', label: 'Edit replies' },
      {
        key: PERMISSION_KEYS.REVIEWS_DELETE_REPLY,
        action: 'delete_reply',
        label: 'Delete replies',
      },
      {
        key: PERMISSION_KEYS.REVIEWS_APPROVE,
        action: 'approve',
        label: 'Approve / reject AI replies',
      },
      {
        key: PERMISSION_KEYS.REVIEWS_PUBLISH,
        action: 'publish',
        label: 'Publish replies to Google',
      },
    ],
  },
  {
    module: 'automation',
    label: 'Review Automation',
    description: 'Auto-Pilot policies, approval queue settings, and emergency stop',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.AUTOMATION_VIEW, action: 'view', label: 'View automation settings' },
      { key: PERMISSION_KEYS.AUTOMATION_MANAGE, action: 'manage', label: 'Manage automation settings' },
      { key: PERMISSION_KEYS.AUTOMATION_VIEW_LOGS, action: 'view_logs', label: 'View automation logs' },
      {
        key: PERMISSION_KEYS.AUTOMATION_EMERGENCY_STOP,
        action: 'emergency_stop',
        label: 'Control global emergency stop (Super Admin)',
        platformOnly: true,
      },
    ],
  },
  {
    module: 'ai',
    label: 'AI Review Generator',
    description: 'Gemini sentiment analysis and reply draft generation',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.AI_VIEW, action: 'view', label: 'View AI module' },
      { key: PERMISSION_KEYS.AI_GENERATE, action: 'generate', label: 'Generate replies' },
      { key: PERMISSION_KEYS.AI_EDIT_DRAFT, action: 'edit_draft', label: 'Edit generated replies' },
      { key: PERMISSION_KEYS.AI_USE, action: 'use', label: 'Use AI features' },
    ],
  },
  {
    module: 'posts',
    label: 'Posts',
    description: 'Posts and AI Content Studio with demo publishing',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.POSTS_VIEW, action: 'view', label: 'View posts' },
      { key: PERMISSION_KEYS.POSTS_AUTO, action: 'auto', label: 'Manage Auto-Post' },
      { key: PERMISSION_KEYS.POSTS_SCHEDULE, action: 'schedule', label: 'Schedule posts' },
      { key: PERMISSION_KEYS.POSTS_APPROVE, action: 'approve', label: 'Approve posts' },
      { key: PERMISSION_KEYS.POSTS_IMAGES, action: 'images', label: 'Generate AI images' },
      { key: PERMISSION_KEYS.POSTS_AI, action: 'ai', label: 'Generate AI content' },
      { key: PERMISSION_KEYS.POSTS_CREATE, action: 'create', label: 'Create posts' },
      { key: PERMISSION_KEYS.POSTS_EDIT, action: 'edit', label: 'Edit posts' },
      { key: PERMISSION_KEYS.POSTS_PUBLISH, action: 'publish', label: 'Publish posts' },
      { key: PERMISSION_KEYS.POSTS_DELETE, action: 'delete', label: 'Delete posts' },
    ],
  },
  {
    module: 'media',
    label: 'Media',
    description: 'Media & Photos Studio, brand assets and demo Google publishing',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.MEDIA_VIEW, action: 'view', label: 'View media' },
      {key:PERMISSION_KEYS.MEDIA_PUBLISH,action:'publish',label:'Demo publish media'},
      {key:PERMISSION_KEYS.MEDIA_SYNC,action:'sync',label:'Sync Google media'},
      {key:PERMISSION_KEYS.MEDIA_BRAND,action:'brand',label:'Manage brand assets'},
      {key:PERMISSION_KEYS.MEDIA_AI,action:'ai',label:'Generate AI images'},
      {key:PERMISSION_KEYS.MEDIA_DOWNLOAD,action:'download',label:'Download media'},
      {key:PERMISSION_KEYS.MEDIA_EDIT,action:'edit',label:'Edit media'},
      { key: PERMISSION_KEYS.MEDIA_UPLOAD, action: 'upload', label: 'Upload media' },
      { key: PERMISSION_KEYS.MEDIA_DELETE, action: 'delete', label: 'Delete media' },
    ],
  },
  {
    module: 'analytics',
    label: 'Analytics',
    description: 'Performance metrics and rating telemetry',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.ANALYTICS_VIEW, action: 'view', label: 'View analytics' },
      {key:PERMISSION_KEYS.ANALYTICS_INSIGHTS,action:'insights',label:'Analytics insights'},
      {key:PERMISSION_KEYS.ANALYTICS_TEAM,action:'team',label:'Analytics team'},
      {key:PERMISSION_KEYS.ANALYTICS_AI_USAGE,action:'ai_usage',label:'Analytics ai_usage'},
      {key:PERMISSION_KEYS.ANALYTICS_COMPARE,action:'compare',label:'Analytics compare'},
      {key:PERMISSION_KEYS.ANALYTICS_GOOGLE,action:'google',label:'Analytics google'},
      { key: PERMISSION_KEYS.ANALYTICS_EXPORT, action: 'export', label: 'Export analytics' },
    ],
  },
  {
    module: 'search_console',
    label: 'Search Console',
    description: 'Google Search Console property telemetry and search analytics',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.SEARCH_CONSOLE_VIEW, action: 'view', label: 'View Search Console' },
      {
        key: PERMISSION_KEYS.SEARCH_CONSOLE_MANAGE,
        action: 'manage',
        label: 'Manage connection',
      },
    ],
  },
  {
    module: 'instagram',
    label: 'Instagram',
    description: 'Meta Instagram Professional account connection and insights',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.INSTAGRAM_VIEW, action: 'view', label: 'View Instagram insights' },
      {
        key: PERMISSION_KEYS.INSTAGRAM_MANAGE,
        action: 'manage',
        label: 'Manage Instagram connections',
      },
    ],
  },
  {
    module: 'ranking',
    label: 'Local Ranking',
    description: 'Tracked local search keywords, projects, and rank history',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.RANKING_VIEW, action: 'view', label: 'View ranking' },
      {
        key: PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS,
        action: 'manage_keywords',
        label: 'Manage keywords',
      },
      { key: PERMISSION_KEYS.RANKING_EXPORT, action: 'export', label: 'Export ranking data' },
    ],
  },
  {
    module: 'reports',
    label: 'Reports',
    description: 'Scheduled & downloadable performance, reviews, GA4, and Search Console reports',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.REPORTS_VIEW, action: 'view', label: 'View reports' },
      { key: PERMISSION_KEYS.REPORTS_GENERATE, action: 'generate', label: 'Generate reports' },
      { key: PERMISSION_KEYS.REPORTS_EXPORT, action: 'export', label: 'Download / export reports' },
    ],
  },
  {
    module: 'billing',
    label: 'Subscription & Billing',
    description: 'Subscription entitlements, invoices, and Razorpay checkout',
    implemented: true,
    actions: [
      {
        key: PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION,
        action: 'view_subscription',
        label: 'View subscription',
      },
      {
        key: PERMISSION_KEYS.BILLING_VIEW_INVOICES,
        action: 'view_invoices',
        label: 'View invoices & payment history',
      },
      {
        key: PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION,
        action: 'manage_subscription',
        label: 'Manage subscription & checkout',
      },
    ],
  },
  {
    module: 'team',
    label: 'Team Management',
    description: 'User directory, invitations, and access grants',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.TEAM_VIEW, action: 'view', label: 'View users' },
      { key: PERMISSION_KEYS.TEAM_CREATE, action: 'create', label: 'Invite / create users' },
      {
        key: PERMISSION_KEYS.TEAM_EDIT_PERMISSIONS,
        action: 'edit_permissions',
        label: 'Edit user permissions',
      },
    ],
  },
  {
    module: 'settings',
    label: 'Settings',
    description: 'Workspace and platform configuration',
    implemented: true,
    actions: [
      { key: PERMISSION_KEYS.SETTINGS_VIEW, action: 'view', label: 'View settings' },
      { key: PERMISSION_KEYS.SETTINGS_EDIT, action: 'edit', label: 'Edit settings' },
    ],
  },
] as const;

export const BUSINESS_ASSIGNABLE_PERMISSIONS: readonly PermissionKey[] =
  ALL_PERMISSION_KEYS.filter((k) => !PLATFORM_ONLY_PERMISSIONS.has(k));

/**
 * Planned modules (GA4, Search Console, Reports, Ranking, Instagram) are represented
 * in the permission architecture via `implemented: false` catalog modules or reserved
 * module identifiers, and are never granted as active access before implementation.
 */
export const UNIMPLEMENTED_PERMISSION_KEYS: readonly PermissionKey[] =
  PERMISSION_CATALOG.filter((m) => !m.implemented).flatMap((m) =>
    m.actions.map((a) => a.key),
  );

export const UNIMPLEMENTED_PERMISSIONS = new Set<PermissionKey>(
  UNIMPLEMENTED_PERMISSION_KEYS,
);

export const FUTURE_PLANNED_MODULES = [
  'ga4',
  'search_console',
  'reports',
  'ranking',
  'instagram',
] as const;

export const TENANT_DISALLOWED_PERMISSIONS = new Set<PermissionKey>([
  ...PLATFORM_ONLY_PERMISSIONS,
  ...UNIMPLEMENTED_PERMISSIONS,
]);

export const IMPLEMENTED_BUSINESS_PERMISSIONS: readonly PermissionKey[] =
  BUSINESS_ASSIGNABLE_PERMISSIONS.filter(
    (k) => !UNIMPLEMENTED_PERMISSIONS.has(k),
  );

const MANAGER_BASE: PermissionKey[] = [
 PERMISSION_KEYS.NOTIFICATIONS_VIEW, PERMISSION_KEYS.NOTIFICATIONS_PREFERENCES, PERMISSION_KEYS.NOTIFICATIONS_BUSINESS,
  PERMISSION_KEYS.DASHBOARD_VIEW,
  PERMISSION_KEYS.BUSINESSES_VIEW,
  PERMISSION_KEYS.BUSINESSES_EDIT,
  PERMISSION_KEYS.LOCATIONS_VIEW,
  PERMISSION_KEYS.LOCATIONS_ADD,
  PERMISSION_KEYS.LOCATIONS_EDIT,
  PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
  PERMISSION_KEYS.REVIEWS_VIEW,
  PERMISSION_KEYS.REVIEWS_REPLY,
  PERMISSION_KEYS.REVIEWS_EDIT_REPLY,
  PERMISSION_KEYS.REVIEWS_DELETE_REPLY,
  PERMISSION_KEYS.AI_VIEW,
  PERMISSION_KEYS.AI_GENERATE,
  PERMISSION_KEYS.AI_EDIT_DRAFT,
  PERMISSION_KEYS.AI_USE,
  PERMISSION_KEYS.POSTS_VIEW,
  PERMISSION_KEYS.POSTS_CREATE,
  PERMISSION_KEYS.POSTS_EDIT,
  PERMISSION_KEYS.POSTS_PUBLISH,
  PERMISSION_KEYS.POSTS_DELETE,
  PERMISSION_KEYS.MEDIA_VIEW,
  PERMISSION_KEYS.MEDIA_UPLOAD,
  PERMISSION_KEYS.MEDIA_DELETE,
  PERMISSION_KEYS.ANALYTICS_VIEW,
  PERMISSION_KEYS.ANALYTICS_EXPORT,
  PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION,
  PERMISSION_KEYS.BILLING_VIEW_INVOICES,
  PERMISSION_KEYS.TEAM_VIEW,
  PERMISSION_KEYS.SETTINGS_VIEW,
];

const STAFF_BASE: PermissionKey[] = [
 PERMISSION_KEYS.NOTIFICATIONS_VIEW, PERMISSION_KEYS.NOTIFICATIONS_PREFERENCES, PERMISSION_KEYS.NOTIFICATIONS_BUSINESS,
  PERMISSION_KEYS.DASHBOARD_VIEW,
  PERMISSION_KEYS.BUSINESSES_VIEW,
  PERMISSION_KEYS.LOCATIONS_VIEW,
  PERMISSION_KEYS.REVIEWS_VIEW,
  PERMISSION_KEYS.AI_VIEW,
  PERMISSION_KEYS.AI_GENERATE,
  PERMISSION_KEYS.AI_EDIT_DRAFT,
  PERMISSION_KEYS.AI_USE,
  PERMISSION_KEYS.POSTS_VIEW,
  PERMISSION_KEYS.POSTS_CREATE,
  PERMISSION_KEYS.MEDIA_VIEW,
  PERMISSION_KEYS.MEDIA_UPLOAD,
  PERMISSION_KEYS.ANALYTICS_VIEW,
];

const VIEWER_BASE: PermissionKey[] = [
 PERMISSION_KEYS.NOTIFICATIONS_VIEW, PERMISSION_KEYS.NOTIFICATIONS_PREFERENCES, PERMISSION_KEYS.NOTIFICATIONS_BUSINESS,
  PERMISSION_KEYS.DASHBOARD_VIEW,
  PERMISSION_KEYS.BUSINESSES_VIEW,
  PERMISSION_KEYS.LOCATIONS_VIEW,
  PERMISSION_KEYS.REVIEWS_VIEW,
  PERMISSION_KEYS.AI_VIEW,
  PERMISSION_KEYS.POSTS_VIEW,
  PERMISSION_KEYS.MEDIA_VIEW,
  PERMISSION_KEYS.ANALYTICS_VIEW,
  PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION,
];

export const BUSINESS_ROLE_PRESETS: Record<OrganizationRole, readonly PermissionKey[]> = {
  [OrganizationRole.OWNER]: IMPLEMENTED_BUSINESS_PERMISSIONS,
  [OrganizationRole.ADMIN]: IMPLEMENTED_BUSINESS_PERMISSIONS,
  [OrganizationRole.MANAGER]: MANAGER_BASE,
  [OrganizationRole.BUSINESS_MANAGER]: MANAGER_BASE,
  [OrganizationRole.STAFF]: STAFF_BASE,
  [OrganizationRole.BUSINESS_STAFF]: STAFF_BASE,
  [OrganizationRole.VIEWER]: VIEWER_BASE,
  [OrganizationRole.BUSINESS_VIEWER]: VIEWER_BASE,
};

export const PLATFORM_MANAGER_DEFAULT_PERMISSIONS: readonly PermissionKey[] = [
 PERMISSION_KEYS.NOTIFICATIONS_VIEW, PERMISSION_KEYS.NOTIFICATIONS_PREFERENCES, PERMISSION_KEYS.NOTIFICATIONS_BUSINESS,
  PERMISSION_KEYS.DASHBOARD_VIEW,
  PERMISSION_KEYS.BUSINESSES_VIEW,
  PERMISSION_KEYS.BUSINESSES_CREATE,
  PERMISSION_KEYS.BUSINESSES_EDIT,
  PERMISSION_KEYS.LOCATIONS_VIEW,
  PERMISSION_KEYS.REVIEWS_VIEW,
  PERMISSION_KEYS.AI_VIEW,
  PERMISSION_KEYS.POSTS_VIEW,
  PERMISSION_KEYS.MEDIA_VIEW,
  PERMISSION_KEYS.ANALYTICS_VIEW,
  PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION,
  PERMISSION_KEYS.BILLING_VIEW_INVOICES,
  PERMISSION_KEYS.TEAM_VIEW,
  PERMISSION_KEYS.SETTINGS_VIEW,
];

export const PLATFORM_ROLE_PRESETS: Record<PlatformRole, readonly PermissionKey[]> = {
  [PlatformRole.SUPER_ADMIN]: ALL_PERMISSION_KEYS,
  [PlatformRole.PLATFORM_ADMIN]: ALL_PERMISSION_KEYS.filter(
    (k) =>
      k !== PERMISSION_KEYS.AUTOMATION_EMERGENCY_STOP &&
      !UNIMPLEMENTED_PERMISSIONS.has(k),
  ),
  [PlatformRole.PLATFORM_MANAGER]: PLATFORM_MANAGER_DEFAULT_PERMISSIONS,
  [PlatformRole.SUPPORT]: VIEWER_BASE,
};

export interface PermissionTemplateDefinition {
  id: string;
  label: string;
  description: string;
  accountKind: 'BUSINESS_USER' | 'PLATFORM_MANAGER';
  defaultRole: OrganizationRole | PlatformRole;
  isCustom?: boolean;
  permissions: readonly PermissionKey[];
}

export const PERMISSION_TEMPLATES: readonly PermissionTemplateDefinition[] = [
  {
    id: 'business_administrator',
    label: 'Business Administrator',
    description:
      'Full workspace administration across locations, Google connections, reviews, AI, team, and billing',
    accountKind: 'BUSINESS_USER',
    defaultRole: OrganizationRole.ADMIN,
    permissions: BUSINESS_ASSIGNABLE_PERMISSIONS,
  },
  {
    id: 'business_manager',
    label: 'Business Manager',
    description:
      'Day-to-day management of locations, reviews, AI replies, analytics, and team visibility',
    accountKind: 'BUSINESS_USER',
    defaultRole: OrganizationRole.BUSINESS_MANAGER,
    permissions: MANAGER_BASE,
  },
  {
    id: 'review_manager',
    label: 'Review Manager',
    description:
      'Dedicated review monitoring, reply management, and Gemini AI draft generation',
    accountKind: 'BUSINESS_USER',
    defaultRole: OrganizationRole.BUSINESS_MANAGER,
    permissions: [
      PERMISSION_KEYS.DASHBOARD_VIEW,
      PERMISSION_KEYS.BUSINESSES_VIEW,
      PERMISSION_KEYS.LOCATIONS_VIEW,
      PERMISSION_KEYS.REVIEWS_VIEW,
      PERMISSION_KEYS.REVIEWS_REPLY,
      PERMISSION_KEYS.REVIEWS_EDIT_REPLY,
      PERMISSION_KEYS.REVIEWS_DELETE_REPLY,
      PERMISSION_KEYS.AI_VIEW,
      PERMISSION_KEYS.AI_GENERATE,
      PERMISSION_KEYS.AI_EDIT_DRAFT,
      PERMISSION_KEYS.AI_USE,
    ],
  },
  {
    id: 'content_manager',
    label: 'Content Manager',
    description:
      'Posts and Media management across assigned locations (future publishing modules marked planned)',
    accountKind: 'BUSINESS_USER',
    defaultRole: OrganizationRole.BUSINESS_STAFF,
    permissions: [
      PERMISSION_KEYS.DASHBOARD_VIEW,
      PERMISSION_KEYS.BUSINESSES_VIEW,
      PERMISSION_KEYS.LOCATIONS_VIEW,
      PERMISSION_KEYS.POSTS_VIEW,
      PERMISSION_KEYS.POSTS_CREATE,
      PERMISSION_KEYS.POSTS_EDIT,
      PERMISSION_KEYS.POSTS_PUBLISH,
      PERMISSION_KEYS.POSTS_DELETE,
      PERMISSION_KEYS.MEDIA_VIEW,
      PERMISSION_KEYS.MEDIA_UPLOAD,
      PERMISSION_KEYS.MEDIA_DELETE,
    ],
  },
  {
    id: 'analytics_reporting_viewer',
    label: 'Analytics and Reporting Viewer',
    description:
      'Read & export visibility across performance analytics, Search Console, ranking, and reports',
    accountKind: 'BUSINESS_USER',
    defaultRole: OrganizationRole.BUSINESS_VIEWER,
    permissions: [
      PERMISSION_KEYS.DASHBOARD_VIEW,
      PERMISSION_KEYS.BUSINESSES_VIEW,
      PERMISSION_KEYS.LOCATIONS_VIEW,
      PERMISSION_KEYS.ANALYTICS_VIEW,
      PERMISSION_KEYS.ANALYTICS_EXPORT,
      PERMISSION_KEYS.SEARCH_CONSOLE_VIEW,
      PERMISSION_KEYS.INSTAGRAM_VIEW,
      PERMISSION_KEYS.RANKING_VIEW,
      PERMISSION_KEYS.RANKING_EXPORT,
      PERMISSION_KEYS.REPORTS_VIEW,
      PERMISSION_KEYS.REPORTS_GENERATE,
      PERMISSION_KEYS.REPORTS_EXPORT,
    ],
  },
  {
    id: 'read_only_user',
    label: 'Read-Only User',
    description:
      'View-only access across dashboards, locations, reviews, AI drafts, and analytics',
    accountKind: 'BUSINESS_USER',
    defaultRole: OrganizationRole.BUSINESS_VIEWER,
    permissions: VIEWER_BASE,
  },
  {
    id: 'custom_permissions',
    label: 'Custom Permissions',
    description: 'Start from current selection and customize individual actions',
    accountKind: 'BUSINESS_USER',
    defaultRole: OrganizationRole.BUSINESS_VIEWER,
    isCustom: true,
    permissions: [],
  },
  {
    id: 'platform_manager',
    label: 'Platform Operations Manager',
    description:
      'Scoped platform operator baseline across explicitly assigned client businesses',
    accountKind: 'PLATFORM_MANAGER',
    defaultRole: PlatformRole.PLATFORM_MANAGER,
    permissions: PLATFORM_MANAGER_DEFAULT_PERMISSIONS,
  },
  {
    id: 'platform_custom',
    label: 'Custom Platform Permissions',
    description: 'Customize platform-level module actions within assigned scope',
    accountKind: 'PLATFORM_MANAGER',
    defaultRole: PlatformRole.PLATFORM_MANAGER,
    isCustom: true,
    permissions: [],
  },
];

export function resolveEffectivePermissionSet(
  basePermissions: readonly PermissionKey[],
  overrides: Array<{ permissionKey: string; granted: boolean }>,
  disallowedSet?: Set<PermissionKey>,
): PermissionKey[] {
  const effective = new Set<PermissionKey>(basePermissions);

  for (const override of overrides) {
    if (!VALID_PERMISSION_SET.has(override.permissionKey)) continue;
    const key = override.permissionKey as PermissionKey;
    if (override.granted) {
      if (!disallowedSet?.has(key)) {
        effective.add(key);
      }
    } else {
      effective.delete(key);
    }
  }

  if (disallowedSet) {
    for (const blocked of disallowedSet) {
      effective.delete(blocked);
    }
  }

  return Array.from(effective);
}
