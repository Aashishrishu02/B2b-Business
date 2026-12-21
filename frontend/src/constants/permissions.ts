import { PlatformRole } from '../types/api';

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

export function hasTenantPermission(
  effectivePermissions: readonly string[] | undefined,
  required: string | readonly string[],
): boolean {
  if (!effectivePermissions) return false;
  const list = Array.isArray(required) ? required : [required];
  return list.every((perm) => effectivePermissions.includes(perm));
}

export function hasPlatformPermission(
  admin:
    | {
        role?: PlatformRole;
        effectivePermissions?: readonly string[];
      }
    | null
    | undefined,
  required: string | readonly string[],
): boolean {
  if (!admin) return false;
  if (admin.role === PlatformRole.SUPER_ADMIN) {
    return true;
  }
  const perms = admin.effectivePermissions ?? [];
  const list = Array.isArray(required) ? required : [required];
  return list.every((perm) => perms.includes(perm));
}
