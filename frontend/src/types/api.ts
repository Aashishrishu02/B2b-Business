export const OrganizationRole = {
  OWNER: 'OWNER',
  ADMIN: 'ADMIN',
  MANAGER: 'MANAGER',
  STAFF: 'STAFF',
  VIEWER: 'VIEWER',
  BUSINESS_MANAGER: 'BUSINESS_MANAGER',
  BUSINESS_STAFF: 'BUSINESS_STAFF',
  BUSINESS_VIEWER: 'BUSINESS_VIEWER',
} as const;
export type OrganizationRole =
  (typeof OrganizationRole)[keyof typeof OrganizationRole];

export const MembershipStatus = {
  ACTIVE: 'ACTIVE',
  INVITED: 'INVITED',
  SUSPENDED: 'SUSPENDED',
  REVOKED: 'REVOKED',
} as const;
export type MembershipStatus =
  (typeof MembershipStatus)[keyof typeof MembershipStatus];

export const OrganizationStatus = {
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type OrganizationStatus =
  (typeof OrganizationStatus)[keyof typeof OrganizationStatus];

export const OrganizationType = {
  BUSINESS: 'BUSINESS',
  AGENCY: 'AGENCY',
} as const;
export type OrganizationType =
  (typeof OrganizationType)[keyof typeof OrganizationType];

export const AgencyClientStatus = {
  ACTIVE: 'ACTIVE',
  INVITED: 'INVITED',
  OFFBOARDING: 'OFFBOARDING',
  DISCONNECTED: 'DISCONNECTED',
} as const;
export type AgencyClientStatus =
  (typeof AgencyClientStatus)[keyof typeof AgencyClientStatus];

export const ClientAccessRole = {
  CLIENT_OWNER: 'CLIENT_OWNER',
  CLIENT_MANAGER: 'CLIENT_MANAGER',
  CLIENT_VIEWER: 'CLIENT_VIEWER',
} as const;
export type ClientAccessRole =
  (typeof ClientAccessRole)[keyof typeof ClientAccessRole];

export const GoogleAuthModel = {
  OWNER_OAUTH: 'OWNER_OAUTH',
  AGENCY_MANAGER: 'AGENCY_MANAGER',
} as const;
export type GoogleAuthModel =
  (typeof GoogleAuthModel)[keyof typeof GoogleAuthModel];

export const PlatformRole = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  PLATFORM_ADMIN: 'PLATFORM_ADMIN',
  PLATFORM_MANAGER: 'PLATFORM_MANAGER',
  SUPPORT: 'SUPPORT',
} as const;
export type PlatformRole = (typeof PlatformRole)[keyof typeof PlatformRole];

export const PlanInterval = {
  MONTHLY: 'MONTHLY',
  YEARLY: 'YEARLY',
  CUSTOM: 'CUSTOM',
} as const;
export type PlanInterval = (typeof PlanInterval)[keyof typeof PlanInterval];

export const SubscriptionStatus = {
  TRIALING: 'TRIALING',
  ACTIVE: 'ACTIVE',
  PAST_DUE: 'PAST_DUE',
  CANCELED: 'CANCELED',
  EXPIRED: 'EXPIRED',
  PAUSED: 'PAUSED',
} as const;
export type SubscriptionStatus =
  (typeof SubscriptionStatus)[keyof typeof SubscriptionStatus];

export const UsageMetricType = {
  CONNECTED_GOOGLE_ACCOUNTS: 'CONNECTED_GOOGLE_ACCOUNTS',
  MANAGED_LOCATIONS: 'MANAGED_LOCATIONS',
  LOCATIONS_PER_CLIENT: 'LOCATIONS_PER_CLIENT',
  AGENCY_CLIENTS: 'AGENCY_CLIENTS',
  REVIEWS_PROCESSED: 'REVIEWS_PROCESSED',
  AI_RESPONSES_GENERATED: 'AI_RESPONSES_GENERATED',
  API_OPERATIONS: 'API_OPERATIONS',
} as const;
export type UsageMetricType =
  (typeof UsageMetricType)[keyof typeof UsageMetricType];

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
  timestamp: string;
  requestId?: string;
}

export interface ApiErrorResponse {
  success: false;
  statusCode: number;
  error: string;
  code?: string;
  message: string | string[];
  path: string;
  timestamp: string;
  requestId?: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  isEmailVerified: boolean;
  emailVerifiedAt: string | null;
  mustChangePassword?: boolean;
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  user: UserProfile;
  tokens: AuthTokens;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  type: OrganizationType;
  status: OrganizationStatus;
  category?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  websiteUrl?: string | null;
  city?: string | null;
  country?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationWithCounts extends Organization {
  _count: {
    memberships: number;
    googleAccounts: number;
    locations: number;
  };
}

export interface OrganizationMembershipSummary {
  id: string;
  role: OrganizationRole;
  status: MembershipStatus;
  joinedAt: string | null;
  effectivePermissions?: string[];
}

export interface UserOrganizationItem {
  organization: Organization;
  membership: OrganizationMembershipSummary;
}

export interface OrganizationMember {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  status: MembershipStatus;
  invitedByUserId: string | null;
  invitedAt: string | null;
  joinedAt: string | null;
  createdAt: string;
  updatedAt: string;
  user: {
    id: string;
    name: string;
    email: string;
    status: string;
  };
}

export interface PendingInvitation {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  status: MembershipStatus;
  invitedAt: string | null;
  organization: {
    id: string;
    name: string;
    slug: string;
    status: OrganizationStatus;
  };
}

export interface PlanLimit {
  id: string;
  planId: string;
  metricType: UsageMetricType;
  limitValue: number | null;
  isUnlimited: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  interval: PlanInterval;
  amountPaise: number;
  currency: string;
  trialDays: number;
  features?: string[];
  allowedModules?: string[];
  isActive: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
  limits: PlanLimit[];
}

export interface Subscription {
  id: string;
  organizationId: string;
  planId: string;
  status: SubscriptionStatus;
  startDate: string;
  endDate: string | null;
  trialStartDate: string | null;
  trialEndDate: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  canceledAt: string | null;
  cancelAtPeriodEnd?: boolean;
  cancellationReason?: string | null;
  pastDueAt?: string | null;
  gracePeriodEndsAt?: string | null;
  lastRenewedAt?: string | null;
  renewalCount?: number;
  expiredAt?: string | null;
  scheduledPlanId?: string | null;
  scheduledPlan?: Pick<
    Plan,
    'id' | 'code' | 'name' | 'interval' | 'amountPaise' | 'currency'
  > | null;
  createdAt: string;
  updatedAt: string;
  plan: Plan;
}

export interface UsageMetricItem {
  metricType: UsageMetricType;
  quantity: number;
  limitValue: number | null;
  isUnlimited: boolean;
}

export interface UsageSummary {
  organizationId: string;
  subscriptionId: string | null;
  periodStart: string;
  periodEnd: string;
  metrics: UsageMetricItem[];
}

export interface BillingStatus {
  organizationId: string;
  subscription: Subscription | null;
  billingMode?: 'MANUAL_ORDER';
  gracePeriodDays?: number;
  paymentGateway: {
    configured: boolean;
    provider: string | null;
    mode?: 'test';
    keyId?: string | null;
    message: string;
  };
}

export interface PaymentTransactionItem {
  id: string;
  organizationId: string;
  subscriptionId: string | null;
  planId: string;
  provider: string;
  purpose: 'INITIAL_PURCHASE' | 'RENEWAL' | 'PLAN_UPGRADE';
  status:
    | 'CREATED'
    | 'ATTEMPTED'
    | 'AUTHORIZED'
    | 'CAPTURED'
    | 'FAILED'
    | 'REFUNDED'
    | 'EXPIRED';
  receipt: string;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  amountPaise: number;
  currency: string;
  periodDays: number;
  failureCode: string | null;
  failureReason: string | null;
  capturedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  plan?: { id: string; code: string; name: string; interval: PlanInterval };
  organization?: { id: string; name: string; slug: string };
  invoice?: { id: string; invoiceNumber: string; status: 'PAID' | 'REFUNDED' | 'VOID' } | null;
}

export interface InvoiceItem {
  id: string;
  invoiceNumber: string;
  organizationId: string;
  subscriptionId: string | null;
  paymentTransactionId: string;
  planId: string;
  status: 'PAID' | 'REFUNDED' | 'VOID';
  amountPaise: number;
  subtotalPaise: number;
  taxPaise: number;
  currency: string;
  description: string;
  billingName: string | null;
  billingEmail: string | null;
  periodStart: string;
  periodEnd: string;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  issuedAt: string;
  refundedAt: string | null;
  plan?: { id: string; code: string; name: string; interval: PlanInterval };
  organization?: { id: string; name: string; slug: string };
}

export interface AdminBillingOverview {
  billingMode: 'MANUAL_ORDER';
  gateway: BillingStatus['paymentGateway'];
  subscriptions: {
    active: number;
    trialing: number;
    pastDue: number;
    canceled: number;
    expired: number;
  };
  payments: {
    capturedCount: number;
    capturedRevenuePaise: number;
    currency: string;
    failedOrAttemptedCount: number;
  };
  webhooks: {
    pendingCount: number;
    failedCount: number;
  };
}

export interface AdminSubscriptionItem extends Subscription {
  organization?: {
    id: string;
    name: string;
    slug: string;
    status: OrganizationStatus;
  };
}

export interface AdminWebhookEventItem {
  id: string;
  provider: string;
  externalEventId: string;
  eventType: string;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  signatureVerified: boolean;
  status: 'RECEIVED' | 'PROCESSING' | 'PROCESSED' | 'IGNORED' | 'FAILED';
  processingAttempts: number;
  lastError: string | null;
  receivedAt: string;
  processedAt: string | null;
}

export interface PaginatedBillingList<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface AuditLogEntry {
  id: string;
  actorType: 'USER' | 'PLATFORM_ADMIN' | 'SYSTEM';
  userId: string | null;
  platformAdminId: string | null;
  organizationId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface PlatformAdminProfile {
  id: string;
  email: string;
  name: string;
  role: PlatformRole;
  status: 'ACTIVE' | 'SUSPENDED';
  mustChangePassword?: boolean;
  effectivePermissions?: string[];
  assignedBusinessIds?: string[] | null;
  unrestrictedBusinesses?: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformAuthResponse {
  admin: PlatformAdminProfile;
  tokens: AuthTokens;
}

export type PlatformDatePreset = '7d' | '30d' | '90d' | 'custom';

export interface PlatformPortfolioSummary {
  locationsCount: number;
  activeLocationsCount: number;
  verifiedLocationsCount: number;
  totalReviews: number;
  pendingReplies: number;
  repliedCount: number;
  averageRating: number | null;
  googleConnectionSummary: {
    total: number;
    active: number;
    reauthRequired: number;
    disconnected: number;
    latestStatus: GoogleConnectionStatus | null;
    latestEmail: string | null;
  };
  lastSyncedAt: string | null;
  syncError: string | null;
}

export interface PlatformOrganizationItem extends Organization {
  activeSubscription?: {
    id: string;
    status: SubscriptionStatus;
    currentPeriodEnd: string;
    plan: {
      id: string;
      code: string;
      name: string;
      interval: PlanInterval;
      amountPaise: number;
      currency: string;
    } | null;
  } | null;
  portfolioSummary?: PlatformPortfolioSummary;
  _count: {
    memberships: number;
    googleConnections?: number;
    googleAccounts: number;
    locations: number;
    reviews?: number;
    subscriptions: number;
  };
}

export interface PlatformLocationPortfolioItem {
  id: string;
  organizationId: string;
  organization: {
    id: string;
    name: string;
    slug: string;
    status: OrganizationStatus;
  } | null;
  googleLocationId: string;
  googleResourceName: string;
  name: string;
  address: string | null;
  primaryCategory: string | null;
  phoneNumber: string | null;
  websiteUri: string | null;
  isActive: boolean;
  verificationStatus: 'VERIFIED' | 'UNVERIFIED' | 'UNKNOWN';
  averageRating: number | null;
  reviewCount: number;
  pendingReplies: number;
  connectionStatus: GoogleConnectionStatus | null;
  googleEmail: string | null;
  lastSyncedAt: string | null;
  syncError: string | null;
}

export interface PlatformOverview {
  filters: {
    organizationId: string | null;
    locationId: string | null;
    businessStatus: OrganizationStatus | null;
    googleConnectionStatus: GoogleConnectionStatus | null;
    locationSearch: string | null;
    dateRange: {
      preset: PlatformDatePreset;
      startDate: string;
      endDate: string;
    };
  };
  businesses: {
    total: number;
    active: number;
    inactive: number;
    suspended: number;
    archived: number;
  };
  locations: {
    total: number;
    active: number;
    inactive: number;
    verified: number;
    unverified: number;
    verificationUnknown: number;
  };
  googleAccounts: {
    total: number;
    active: number;
    connectionsTotal: number;
    connectionsActive: number;
    connectionsReauthRequired: number;
    connectionsDisconnected: number;
    connectionsWithSyncError: number;
  };
  reviews: {
    total: number;
    pendingReplies: number;
    repliedCount: number;
    averageRating: number | null;
  };
  dateFilteredReviews: {
    total: number;
    pendingReplies: number;
    repliedCount: number;
    averageRating: number | null;
  };
  performance: {
    dateRange: {
      preset: PlatformDatePreset;
      startDate: string;
      endDate: string;
    };
    metricsAvailable: boolean;
    websiteClicks: number | null;
    phoneCalls: number | null;
    directionRequests: number | null;
    bookings: number | null;
    bookingsAvailable: boolean;
    totalImpressions: number | null;
    rowCount: number;
  };
  subscriptions: {
    active: number;
    trialing: number;
    pastDue: number;
    expired: number;
    canceled: number;
  };
  recentActivity: Array<
    AuditLogEntry & {
      organization?: { id: string; name: string; slug: string } | null;
    }
  >;
}

export interface PlatformBusinessOverview {
  organization: Organization & {
    _count: {
      memberships: number;
      googleConnections: number;
      googleAccounts: number;
      locations: number;
      reviews: number;
      businessPosts: number;
      businessMedia: number;
      agencyClients: number;
      subscriptions: number;
    };
  };
  selectedLocationId?: string | null;
  kpis: {
    connectedGoogleConnections: number;
    connectedGoogleAccounts: number;
    totalLocations: number;
    totalReviews: number;
    pendingReplies: number;
    averageRating: number | null;
    postsCount: number;
    mediaCount: number;
    membersCount: number;
  };
  googleConnections: Array<{
    id: string;
    googleSubjectId: string;
    googleEmail: string | null;
    authModel: GoogleAuthModel;
    status: GoogleConnectionStatus;
    scopes: string[];
    lastError: string | null;
    connectedAt: string;
    lastRefreshedAt: string | null;
    lastSyncedAt: string | null;
    disconnectedAt: string | null;
    agencyClientId: string | null;
    _count: { googleAccounts: number };
  }>;
  googleAccounts: Array<{
    id: string;
    googleConnectionId: string | null;
    accountResourceName: string;
    accountName: string | null;
    accountType: string | null;
    googleEmail: string | null;
    verificationState: string | null;
    status: GoogleConnectionStatus;
    lastSyncedAt: string | null;
    lastSyncError: string | null;
    _count: { locations: number };
  }>;
  subscription: Subscription | null;
  usageSummary: UsageSummary;
  recentReviews: BusinessReviewItem[];
  recentActivity: AuditLogEntry[];
}

export interface PlatformBusinessLocationItem {
  id: string;
  name: string;
  googleLocationId: string;
  googleResourceName: string;
  storeCode: string | null;
  address: string | null;
  phoneNumber: string | null;
  websiteUri: string | null;
  primaryCategory: string | null;
  averageRating: number | null;
  totalReviewCount: number;
  isActive: boolean;
  replyMode: string;
  autoPilotEnabled: boolean;
  lastProfileSyncAt: string | null;
  lastReviewSyncAt: string | null;
  lastSyncError: string | null;
  googleAccount: {
    id: string;
    accountName: string | null;
    accountResourceName: string;
    googleEmail: string | null;
    status: GoogleConnectionStatus;
  } | null;
  agencyClient: {
    id: string;
    name: string;
    slug: string;
    status: AgencyClientStatus;
  } | null;
  _count: {
    reviews: number;
    mediaItems: number;
    posts: number;
  };
}

export interface PlatformBusinessPostItem extends BusinessPostItem {
  locationId: string;
  googlePostName: string;
  languageCode: string | null;
  media?: unknown;
  googleUpdatedAt: string | null;
  location?: {
    id: string;
    name: string;
    googleLocationId: string;
  } | null;
}

export interface PlatformBusinessMediaItem extends BusinessMediaItem {
  locationId: string;
  googleMediaName: string;
  location?: {
    id: string;
    name: string;
    googleLocationId: string;
  } | null;
}

export interface PlatformBusinessAnalytics {
  dashboard: GbpDashboardOverview;
  usageSummary: UsageSummary;
  recentMetrics: Array<{
    id: string;
    locationId: string;
    metricType: string;
    metricDate: string;
    value: number;
  }>;
  dateRange?: {
    preset: PlatformDatePreset;
    startDate: string;
    endDate: string;
  };
}

export interface PlatformBusinessMembersPayload {
  memberships: Array<
    OrganizationMember & {
      user: OrganizationMember['user'] & {
        lastLoginAt?: string | null;
      };
    }
  >;
  agencyClients: Array<{
    id: string;
    name: string;
    slug: string;
    status: AgencyClientStatus;
    contactEmail: string | null;
    _count: {
      locations: number;
      googleConnections: number;
      memberships: number;
    };
  }>;
  activeLocationAssignmentCount: number;
}

export interface PlatformPaymentTransactionItem {
  id: string;
  organizationId: string;
  subscriptionId: string | null;
  planId: string;
  provider: string;
  purpose: string;
  status: string;
  receipt: string;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  amountPaise: number;
  currency: string;
  periodDays: number;
  failureCode: string | null;
  failureReason: string | null;
  capturedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  plan: {
    id: string;
    code: string;
    name: string;
  } | null;
}

export interface PlatformBusinessSubscriptionPayload {
  currentSubscription: Subscription | null;
  subscriptionHistory: Subscription[];
  usageSummary: UsageSummary;
  paymentTransactions: PlatformPaymentTransactionItem[];
}

export interface PlatformConfigItem {
  id: string;
  key: string;
  value: string;
  description: string | null;
  isPublic: boolean;
  updatedByAdminId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HealthReport {
  status: 'ok' | 'degraded';
  timestamp: string;
  uptimeSeconds: number;
  checks: {
    application: { status: 'up' };
    postgres: { status: 'up' | 'down'; latencyMs?: number };
    redis: { status: 'up' | 'down'; latencyMs?: number };
  };
}

export const GoogleConnectionStatus = {
  ACTIVE: 'ACTIVE',
  REAUTH_REQUIRED: 'REAUTH_REQUIRED',
  DISCONNECTED: 'DISCONNECTED',
} as const;
export type GoogleConnectionStatus =
  (typeof GoogleConnectionStatus)[keyof typeof GoogleConnectionStatus];

export const ReviewStatus = {
  NEW: 'NEW',
  AI_PROCESSING: 'AI_PROCESSING',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  PUBLISH_QUEUED: 'PUBLISH_QUEUED',
  PUBLISHED: 'PUBLISHED',
  FAILED: 'FAILED',
  ESCALATED: 'ESCALATED',
  IGNORED: 'IGNORED',
} as const;
export type ReviewStatus = (typeof ReviewStatus)[keyof typeof ReviewStatus];

export interface GoogleConfigStatus {
  configured: boolean;
  validClientFormat: boolean;
  redirectUri: string | null;
  issues: string[];
  requiredScopes: string[];
}

export interface GoogleConnectionItem {
  id: string;
  organizationId: string;
  agencyClientId?: string | null;
  authModel?: GoogleAuthModel;
  userConsentAt?: string | null;
  offboardingStatus?: string;
  offboardingDueAt?: string | null;
  googleSubjectId: string;
  googleEmail: string | null;
  scopes: string[];
  status: GoogleConnectionStatus;
  lastError: string | null;
  connectedAt: string;
  lastRefreshedAt: string | null;
  lastSyncedAt?: string | null;
  disconnectedAt: string | null;
  accessTokenExpiresAt: string | null;
  locationsCount?: number;
  googleAccounts?: Array<{
    id: string;
    accountResourceName: string;
    accountName: string | null;
    accountType?: string | null;
    role?: string | null;
    status: GoogleConnectionStatus;
    lastSyncedAt: string | null;
    lastSyncError: string | null;
    _count?: {
      locations: number;
    };
  }>;
  agencyClient?: {
    id: string;
    name: string;
    slug: string;
    status: AgencyClientStatus;
  } | null;
  _count?: {
    googleAccounts: number;
  };
}

export interface GoogleAccountItem {
  id: string;
  organizationId: string;
  googleConnectionId: string | null;
  agencyClientId?: string | null;
  accountResourceName: string;
  accountName: string | null;
  accountNumber: string | null;
  accountType: string | null;
  role: string | null;
  permissionLevel: string | null;
  verificationState: string | null;
  vettedState: string | null;
  googleEmail: string | null;
  status: GoogleConnectionStatus;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  agencyClient?: {
    id: string;
    name: string;
    slug: string;
    status: AgencyClientStatus;
  } | null;
  googleConnection?: {
    id: string;
    googleEmail: string | null;
    status: GoogleConnectionStatus;
    lastSyncedAt: string | null;
  } | null;
  _count?: {
    locations: number;
  };
}

export interface BusinessHoursPeriod {
  openDay?: string;
  openTime?: { hours?: number; minutes?: number };
  closeDay?: string;
  closeTime?: { hours?: number; minutes?: number };
}

export interface BusinessLocationItem {
  id: string;
  organizationId: string;
  googleAccountId: string;
  agencyClientId?: string | null;
  retentionExpiresAt?: string | null;
  googleLocationId: string;
  googleResourceName: string;
  name: string;
  agencyClient?: {
    id: string;
    name: string;
    slug: string;
    status: AgencyClientStatus;
  } | null;
  storeCode: string | null;
  languageCode: string | null;
  description: string | null;
  address: string | null;
  phoneNumber: string | null;
  additionalPhones: string[];
  websiteUri: string | null;
  primaryCategory: string | null;
  additionalCategories: Array<{ displayName?: string; name?: string }> | null;
  regularHours: { periods?: BusinessHoursPeriod[] } | null;
  specialHours: { specialHourPeriods?: unknown[] } | null;
  attributes: Array<{ name?: string; values?: unknown[] }> | null;
  openInfo: { status?: string; canReopen?: boolean } | null;
  metadata: Record<string, unknown> | null;
  averageRating: number | null;
  totalReviewCount: number;
  isActive: boolean;
  lastProfileSyncAt: string | null;
  lastReviewSyncAt: string | null;
  lastSyncError: string | null;
  googleAccount?: {
    id: string;
    accountName: string | null;
    accountResourceName: string;
    googleEmail: string | null;
    status: GoogleConnectionStatus;
  };
  _count?: {
    reviews: number;
    mediaItems: number;
    posts: number;
  };
  verificationStatus?: 'VERIFIED' | 'UNVERIFIED' | 'UNKNOWN';
  profileStrength?: {
    score: number;
    label: 'Strong' | 'Good' | 'Fair' | 'Needs Attention';
    completedCount: number;
    totalChecks: number;
    missingItems: string[];
  };
}

export interface BusinessMediaItem {
  id: string;
  googleMediaName: string;
  mediaFormat: string;
  category: string | null;
  googleUrl: string | null;
  thumbnailUrl: string | null;
  description: string | null;
  widthPx: number | null;
  heightPx: number | null;
  googleCreatedAt: string | null;
}

export interface BusinessPostItem {
  id: string;
  googlePostName: string;
  topicType: string | null;
  state: string | null;
  summary: string | null;
  searchUrl: string | null;
  googleCreatedAt: string | null;
}

export interface LocationPerformanceRow {
  id: string;
  metricType: string;
  metricDate: string;
  value: number;
}

export interface BusinessLocationDetail extends BusinessLocationItem {
  mediaItems: BusinessMediaItem[];
  posts: BusinessPostItem[];
  performanceRows: LocationPerformanceRow[];
}

export type BrandTone =
  | 'PROFESSIONAL'
  | 'WARM'
  | 'CONCISE'
  | 'EMPATHETIC'
  | 'APOLOGETIC';

export type AiUrgencyLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type AiRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface ReviewAiAnalysis {
  sentiment: string;
  topics: string[];
  language: string;
  customerIntent: string;
  urgency: AiUrgencyLevel;
  escalationIndicators: string[];
  riskLevel: AiRiskLevel;
  safetyWarnings: string[];
  model: string;
  analyzedAt: string;
  draftGeneratedAt?: string | null;
  brandTone?: BrandTone;
}

export interface AiJobStatusItem {
  id: string;
  bullmqJobId?: string | null;
  organizationId: string;
  reviewId: string;
  locationId: string;
  mode: 'ANALYZE' | 'GENERATE_DRAFT' | 'REGENERATE_DRAFT';
  status: 'QUEUED' | 'RUNNING' | 'RETRYING' | 'COMPLETED' | 'FAILED';
  attempt: number;
  maxAttempts: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  deduplicated?: boolean;
}

export interface ReviewAiAnalysisResponse {
  reviewId: string;
  locationId: string;
  sentiment: string;
  aiDraft: string | null;
  aiAnalysis: ReviewAiAnalysis | null;
  latestJob: AiJobStatusItem | null;
}

export interface BusinessReviewItem {
  id: string;
  locationId: string;
  googleReviewId: string;
  reviewerName: string | null;
  reviewerPhotoUrl: string | null;
  isAnonymous: boolean;
  starRating: number;
  comment: string | null;
  sentiment: string;
  aiDraft: string | null;
  aiAnalysis?: ReviewAiAnalysis | null;
  finalReply: string | null;
  publishedReply: string | null;
  publishedReplyUpdatedAt: string | null;
  status: ReviewStatus;
  googleCreatedAt: string | null;
  googleUpdatedAt: string | null;
  publishedAt: string | null;
  lastPublishError: string | null;
  reviewRevision?: number;
  draftVersion?: number;
  automationVersion?: number;
  lastProcessedRevision?: number | null;
  autoPublishEligible?: boolean;
  autoProcessedAt?: string | null;
  automationPolicyVersion?: number | null;
  processingReason?: string | null;
  location?: {
    id: string;
    name: string;
    googleLocationId?: string;
  };
}

export interface GbpDashboardOverview {
  connectedGoogleConnections: number;
  connectedGoogleAccounts: number;
  totalLocations: number;
  totalReviews: number;
  unansweredReviews: number;
  averageRating: number | null;
  recentReviews: BusinessReviewItem[];
  locations: Array<{
    id: string;
    name: string;
    primaryCategory: string | null;
    averageRating: number | null;
    totalReviewCount: number;
    lastProfileSyncAt: string | null;
    lastReviewSyncAt: string | null;
    _count: { reviews: number };
  }>;
  ratingDistribution: Array<{ rating: number; count: number }>;
  performanceTotals: Array<{ metricType: string; total: number }>;
}

export interface SyncJobItem {
  id: string;
  googleConnectionId?: string | null;
  locationId?: string | null;
  jobType: string;
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'FAILED';
  itemsProcessed: number;
  errorMessage: string | null;
  metadata?: {
    category?: string;
    attempt?: number;
    maxAttempts?: number;
    retryScheduled?: boolean;
    retryAfterSeconds?: number;
    nextRetryAt?: string;
  } | null;
  createdAt: string;
  completedAt: string | null;
}

export interface AgencyClientItem {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  contactName: string | null;
  contactEmail: string | null;
  externalRef: string | null;
  status: AgencyClientStatus;
  notes: string | null;
  offboardingStatus: string;
  offboardingRequestedAt: string | null;
  offboardingDueAt: string | null;
  offboardingCompletedAt: string | null;
  disconnectedAt: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: {
    googleConnections: number;
    googleAccounts: number;
    locations: number;
    memberships: number;
    invitations: number;
  };
}

export interface AgencyClientDetailItem extends AgencyClientItem {
  googleConnections: Array<{
    id: string;
    googleEmail: string | null;
    authModel: GoogleAuthModel;
    status: GoogleConnectionStatus;
    lastError?: string | null;
    connectedAt: string;
    lastRefreshedAt?: string | null;
    lastSyncedAt?: string | null;
    disconnectedAt: string | null;
    offboardingStatus: string;
    _count?: {
      googleAccounts: number;
    };
  }>;
  googleAccounts?: Array<{
    id: string;
    googleConnectionId: string | null;
    accountName: string | null;
    accountResourceName: string;
    googleEmail?: string | null;
    status: GoogleConnectionStatus;
    lastSyncedAt?: string | null;
    lastSyncError?: string | null;
    _count?: {
      locations: number;
    };
  }>;
  locations: Array<{
    id: string;
    name: string;
    address: string | null;
    primaryCategory: string | null;
    isActive: boolean;
    averageRating: number | null;
    totalReviewCount: number;
    retentionExpiresAt: string | null;
  }>;
  memberships: Array<{
    id: string;
    clientRole: ClientAccessRole;
    status: MembershipStatus;
    canViewAnalytics: boolean;
    canViewReviews: boolean;
    canDraftReplies: boolean;
    canPublishReplies: boolean;
    canManageConnections: boolean;
    canTriggerSync: boolean;
    user: { id: string; name: string; email: string; status: string };
  }>;
  invitations: Array<{
    id: string;
    email: string;
    clientRole: ClientAccessRole;
    status: string;
    expiresAt: string;
    acceptedAt: string | null;
    revokedAt: string | null;
    createdAt: string;
  }>;
}

export interface PendingClientInvitationItem {
  id: string;
  email: string;
  clientRole: ClientAccessRole;
  status: string;
  expiresAt: string;
  organization: {
    id: string;
    name: string;
    slug: string;
    type: OrganizationType;
  };
  agencyClient: {
    id: string;
    name: string;
    slug: string;
  };
}

export interface LocationAssignmentItem {
  id: string;
  organizationId: string;
  locationId: string;
  membershipId: string | null;
  agencyClientId: string | null;
  canView: boolean;
  canSync: boolean;
  canDraftReply: boolean;
  canPublishReply: boolean;
  canManageSettings: boolean;
  isActive: boolean;
  createdAt: string;
  location: {
    id: string;
    name: string;
    googleResourceName: string;
    agencyClientId: string | null;
  };
  agencyClient: {
    id: string;
    name: string;
    slug: string;
    status: AgencyClientStatus;
  } | null;
  membership: {
    id: string;
    role: OrganizationRole;
    status: MembershipStatus;
    user: { id: string; name: string; email: string };
  } | null;
}

export interface GoogleRetentionSummary {
  policyDays: number;
  disassociationSlaBusinessDays: number;
  evaluatedAt: string;
  hasExpiredContent: boolean;
  counts: {
    locations: { total: number; expired: number; unstampedLegacy: number };
    reviews: { total: number; expired: number };
    media: { total: number; expired: number };
    posts: { total: number; expired: number };
    performanceRows: { total: number; expired: number };
  };
  activeOffboardings: Array<{
    id: string;
    name: string;
    offboardingStatus: string;
    offboardingRequestedAt: string | null;
    offboardingDueAt: string | null;
  }>;
  recentAudits: Array<{
    id: string;
    actionType: string;
    expiredReviewsPurged: number;
    expiredMediaPurged: number;
    expiredPostsPurged: number;
    expiredMetricsPurged: number;
    locationsScrubbed: number;
    notes: string | null;
    executedAt: string;
  }>;
}

export type ManagedAccountKind = 'BUSINESS_USER' | 'PLATFORM_MANAGER';

export interface PermissionCatalogModule {
  module: string;
  label: string;
  description: string;
  implemented: boolean;
  actions: Array<{
    key: string;
    action: string;
    label: string;
  }>;
}

export type LocationAccessMode = 'ALL_LOCATIONS' | 'SELECTED_LOCATIONS';

export interface BusinessLocationAssignmentInput {
  organizationId: string;
  locationAccessMode: LocationAccessMode;
  locationIds: string[];
}

export interface AssignableLocationItem {
  id: string;
  organizationId: string;
  name: string;
  address: string | null;
  primaryCategory: string | null;
  isActive: boolean;
}

export interface PermissionTemplateDefinition {
  id: string;
  label: string;
  description: string;
  accountKind: ManagedAccountKind;
  defaultRole: OrganizationRole | PlatformRole;
  isCustom?: boolean;
  permissions: string[];
}

export interface PermissionCatalogResponse {
  modules: PermissionCatalogModule[];
  businessAssignableKeys: string[];
  platformOnlyKeys: string[];
  presets: {
    platform: Record<string, string[]>;
    business: Record<string, string[]>;
  };
  templates?: PermissionTemplateDefinition[];
}

export interface ManagedBusinessAssignmentSummary {
  id: string;
  name: string;
  slug: string;
  role?: OrganizationRole;
  status?: string;
  membershipStatus?: string;
  locationAccessMode?: LocationAccessMode;
  assignedLocationsCount?: number;
  assignedLocations?: Array<{
    id: string;
    name: string;
    address: string | null;
  }>;
}

export interface ManagedUserSummary {
  id: string;
  accountKind: ManagedAccountKind;
  name: string;
  email: string;
  role: OrganizationRole | PlatformRole | 'UNASSIGNED';
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt?: string;
  assignedBusinessesCount: number;
  assignedBusinesses: ManagedBusinessAssignmentSummary[];
  effectivePermissionsCount: number;
}

export interface PermissionChangeLogItem {
  id: string;
  targetType: 'USER' | 'PLATFORM_ADMIN';
  targetUserId: string | null;
  targetPlatformAdminId: string | null;
  organizationId: string | null;
  actorType: string;
  actorPlatformAdminId: string | null;
  previousRole: string | null;
  newRole: string | null;
  addedPermissions: string[];
  removedPermissions: string[];
  summary: string | null;
  createdAt: string;
}

export interface ManagedUserDetail {
  accountKind: ManagedAccountKind;
  user: {
    id: string;
    name: string;
    email: string;
    role: OrganizationRole | PlatformRole | 'UNASSIGNED';
    status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
    mustChangePassword: boolean;
    passwordResetAt: string | null;
    lastLoginAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  assignedBusinesses: ManagedBusinessAssignmentSummary[];
  basePermissions: string[];
  overrides: Array<{ permissionKey: string; granted: boolean }>;
  effectivePermissions: string[];
  permissionHistory: PermissionChangeLogItem[];
  recentActivity: AuditLogEntry[];
}
