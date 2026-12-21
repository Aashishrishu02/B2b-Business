import { loadable } from './lib/loadable';

// Route rendering and intent prefetch use the exact same import promise.
export const GoogleAccountsPage = loadable(() =>
  import('./pages/platform/GoogleAccountsPage').then((m) => ({
    default: m.GoogleAccountsPage,
  })),
);
export const PlatformActivityPage = loadable(() =>
  import('./pages/platform/PlatformActivityPage').then((m) => ({
    default: m.PlatformActivityPage,
  })),
);
export const PlatformBusinessDetailPage = loadable(() =>
  import('./pages/platform/PlatformBusinessDetailPage').then((m) => ({
    default: m.PlatformBusinessDetailPage,
  })),
);
export const PlatformBusinessTabPage = loadable(() =>
  import('./pages/platform/PlatformBusinessTabPage').then((m) => ({
    default: m.PlatformBusinessTabPage,
  })),
);
export const PlatformDashboardPage = loadable(() =>
  import('./pages/platform/PlatformDashboardPage').then((m) => ({
    default: m.PlatformDashboardPage,
  })),
);
export const PlatformOrganizationsPage = loadable(() =>
  import('./pages/platform/PlatformOrganizationsPage').then((m) => ({
    default: m.PlatformOrganizationsPage,
  })),
);
export const PlatformUserManagementPage = loadable(() =>
  import('./pages/platform/PlatformUserManagementPage').then((m) => ({
    default: m.PlatformUserManagementPage,
  })),
);
export const PlatformAiAssistantPage = loadable(() =>
  import('./pages/platform/PlatformAiAssistantPage').then((m) => ({
    default: m.PlatformAiAssistantPage,
  })),
);
export const AiAssistantPage = loadable(() =>
  import('./pages/tenant/AiAssistantPage').then((m) => ({
    default: m.AiAssistantPage,
  })),
);
export const DashboardPage = loadable(() =>
  import('./pages/tenant/DashboardPage').then((m) => ({
    default: m.DashboardPage,
  })),
);
export const LocationsPage = loadable(() =>
  import('./pages/tenant/LocationsPage').then((m) => ({
    default: m.LocationsPage,
  })),
);
export const ReviewsPage = loadable(() =>
  import('./pages/tenant/ReviewsPage').then((m) => ({
    default: m.ReviewsPage,
  })),
);
export const SettingsPage = loadable(() =>
  import('./pages/tenant/SettingsPage').then((m) => ({
    default: m.SettingsPage,
  })),
);
export const AutomationSettingsPage = loadable(() =>
  import('./pages/automation/AutomationSettingsPage').then((m) => ({
    default: m.AutomationSettingsPage,
  })),
);
export const AutomationOverviewPage = loadable(() =>
  import('./pages/automation/AutomationOverviewPage').then((m) => ({
    default: m.AutomationOverviewPage,
  })),
);
export const ApprovalQueuePage = loadable(() =>
  import('./pages/automation/ApprovalQueuePage').then((m) => ({
    default: m.ApprovalQueuePage,
  })),
);
export const PublishingHistoryPage = loadable(() =>
  import('./pages/automation/PublishingHistoryPage').then((m) => ({
    default: m.PublishingHistoryPage,
  })),
);
export const NotificationCenterPage = loadable(() =>
  import('./pages/tenant/NotificationCenterPage').then((m) => ({
    default: m.NotificationCenterPage,
  })),
);
export const NotificationSettingsPage = loadable(() =>
  import('./components/notifications/NotificationPreferences').then((m) => ({
    default: m.NotificationSettingsPage,
  })),
);
export const AdvancedAnalyticsPage = loadable(() =>
  import('./pages/tenant/AdvancedAnalyticsPage').then((m) => ({
    default: m.AdvancedAnalyticsPage,
  })),
);
export const WebsiteAnalyticsPage = loadable(() =>
  import('./pages/ga4/WebsiteAnalyticsPage').then((m) => ({
    default: m.WebsiteAnalyticsPage,
  })),
);
export const SearchConsolePage = loadable(() =>
  import('./pages/search-console/SearchConsolePage').then((m) => ({
    default: m.SearchConsolePage,
  })),
);
export const InstagramIntegrationsPage = loadable(() =>
  import('./pages/instagram/InstagramIntegrationsPage').then((m) => ({
    default: m.InstagramIntegrationsPage,
  })),
);
export const ReportsPage = loadable(() =>
  import('./pages/reports/ReportsPage').then((m) => ({
    default: m.ReportsPage,
  })),
);
export const RankingPage = loadable(() =>
  import('./pages/ranking/RankingPage').then((m) => ({
    default: m.RankingPage,
  })),
);
export const SubscriptionPage = loadable(() =>
  import('./pages/tenant/SubscriptionPage').then((m) => ({
    default: m.SubscriptionPage,
  })),
);
export const PlatformPlansPage = loadable(() =>
  import('./pages/platform/PlatformPlansPage').then((m) => ({
    default: m.PlatformPlansPage,
  })),
);
export const PlatformSubscriptionsPage = loadable(() =>
  import('./pages/platform/PlatformSubscriptionsPage').then((m) => ({
    default: m.PlatformSubscriptionsPage,
  })),
);
export const MediaStudio = loadable(() =>
  import('./pages/platform/MediaStudio').then((m) => ({
    default: m.MediaStudio,
  })),
);
export const PostsStudio = loadable(() =>
  import('./pages/platform/PostsStudio').then((m) => ({
    default: m.PostsStudio,
  })),
);

interface Page {
  preload: () => Promise<unknown>;
}

const shared: Record<string, Page> = {
  '/analytics': AdvancedAnalyticsPage,
  '/website-analytics': WebsiteAnalyticsPage,
  '/search-console': SearchConsolePage,
  '/instagram': InstagramIntegrationsPage,
  '/reports': ReportsPage,
  '/ranking': RankingPage,
  '/notifications': NotificationCenterPage,
  '/settings/notifications': NotificationSettingsPage,
  '/automation': AutomationSettingsPage,
  '/automation-overview': AutomationOverviewPage,
  '/approval-queue': ApprovalQueuePage,
  '/publishing-history': PublishingHistoryPage,
  '/media': MediaStudio,
  '/posts': PostsStudio,
};
const platform: Record<string, Page> = {
  '/dashboard': PlatformDashboardPage,
  '/businesses': PlatformOrganizationsPage,
  '/google-accounts': GoogleAccountsPage,
  '/locations': PlatformBusinessTabPage,
  '/reviews': PlatformBusinessTabPage,
  '/settings': PlatformBusinessTabPage,
  '/ai-assistant': PlatformAiAssistantPage,
  '/users': PlatformUserManagementPage,
  '/plans': PlatformPlansPage,
  '/subscriptions': PlatformSubscriptionsPage,
  '/activity': PlatformActivityPage,
};
const tenant: Record<string, Page> = {
  '/dashboard': DashboardPage,
  '/locations': LocationsPage,
  '/reviews': ReviewsPage,
  '/subscription': SubscriptionPage,
  '/settings': SettingsPage,
  '/ai-assistant': AiAssistantPage,
};

// Only warm code. In particular, never issue Google, permission or publishing requests.
export function prefetchRoute(path: string, isPlatform: boolean) {
  const connection = (
    navigator as Navigator & { connection?: { saveData?: boolean } }
  ).connection;
  if (connection?.saveData || navigator.onLine === false) return;
  const page =
    isPlatform && path.startsWith('/businesses/')
      ? PlatformBusinessDetailPage
      : (shared[path] ?? (isPlatform ? platform : tenant)[path]);
  void page?.preload().catch(() => undefined);
  if (isPlatform && (path === '/posts' || path === '/media')) {
    void PlatformBusinessTabPage.preload().catch(() => undefined);
  }
}
