import { randomUUID } from 'node:crypto';
import {
  AuditActorType,
  LocationAccessMode,
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  OutboxStatus,
  PaymentAttemptStatus,
  PaymentProvider,
  PaymentPurpose,
  PaymentTransactionStatus,
  PlanInterval,
  PlatformAdminStatus,
  PlatformRole,
  SubscriptionStatus,
  UsageMetricType,
  UserStatus,
  WebhookProcessingStatus,
} from '../../src/generated/prisma/enums.js';

interface UserRow {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  isEmailVerified: boolean;
  emailVerifiedAt: Date | null;
  mustChangePassword: boolean;
  passwordResetAt: Date | null;
  sessionVersion?: number;
  status: UserStatus;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface RefreshSessionRow {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBySessionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface PasswordResetTokenRow {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  requestedIp: string | null;
  createdAt: Date;
}

interface EmailVerificationTokenRow {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  type: OrganizationType;
  status: OrganizationStatus;
  category: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  websiteUrl: string | null;
  city: string | null;
  country: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface OrganizationMembershipRow {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  status: MembershipStatus;
  locationAccessMode?: LocationAccessMode;
  invitedByUserId: string | null;
  invitedAt: Date | null;
  joinedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface PlatformAdminRow {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: PlatformRole;
  status: PlatformAdminStatus;
  mustChangePassword: boolean;
  passwordResetAt: Date | null;
  sessionVersion?: number;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface PlatformRefreshSessionRow {
  id: string;
  platformAdminId: string;
  tokenHash: string;
  familyId: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBySessionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface PlatformConfigRow {
  id: string;
  key: string;
  value: string;
  description: string | null;
  isPublic: boolean;
  updatedByAdminId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface PlanRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  interval: PlanInterval;
  amountPaise: number;
  currency: string;
  trialDays: number;
  isActive: boolean;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface PlanLimitRow {
  id: string;
  planId: string;
  metricType: UsageMetricType;
  limitValue: number | null;
  isUnlimited: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface SubscriptionRow {
  id: string;
  organizationId: string;
  planId: string;
  status: SubscriptionStatus;
  startDate: Date;
  endDate: Date | null;
  trialStartDate: Date | null;
  trialEndDate: Date | null;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  canceledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface UsageRecordRow {
  id: string;
  organizationId: string;
  subscriptionId: string | null;
  metricType: UsageMetricType;
  periodStart: Date;
  periodEnd: Date;
  quantity: number;
  createdAt: Date;
  updatedAt: Date;
}

interface AuditLogRow {
  id: string;
  actorType: AuditActorType;
  userId: string | null;
  platformAdminId: string | null;
  organizationId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  metadata: unknown;
  createdAt: Date;
}

function projectSelect<T extends Record<string, unknown>>(
  row: T,
  select?: Record<string, unknown>,
): Record<string, unknown> {
  if (!select) {
    return { ...row };
  }
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(select)) {
    if (value === true && key in row) {
      result[key] = row[key];
    }
  }
  return result;
}

export class InMemoryPrismaService {
  users: UserRow[] = [];
  refreshSessions: RefreshSessionRow[] = [];
  passwordResetTokens: PasswordResetTokenRow[] = [];
  emailVerificationTokens: EmailVerificationTokenRow[] = [];
  organizations: OrganizationRow[] = [];
  memberships: OrganizationMembershipRow[] = [];
  platformAdmins: PlatformAdminRow[] = [];
  platformRefreshSessions: PlatformRefreshSessionRow[] = [];
  platformConfigs: PlatformConfigRow[] = [];
  plans: PlanRow[] = [];
  planLimits: PlanLimitRow[] = [];
  subscriptions: SubscriptionRow[] = [];
  usageRecords: UsageRecordRow[] = [];
  paymentTransactions: Array<Record<string, any>> = [];
  paymentAttempts: Array<Record<string, any>> = [];
  paymentWebhookEvents: Array<Record<string, any>> = [];
  outboxEvents: Array<Record<string, any>> = [];
  auditLogs: AuditLogRow[] = [];
  googleConnections: Array<Record<string, any>> = [];
  googleAccounts: Array<Record<string, any>> = [];
  locations: Array<Record<string, any>> = [];
  reviews: Array<Record<string, any>> = [];
  businessMediaItems: Array<Record<string, any>> = [];
  businessPosts: Array<Record<string, any>> = [];
  locationPerformances: Array<Record<string, any>> = [];
  syncJobs: Array<Record<string, any>> = [];
  agencyClients: Array<Record<string, any>> = [];
  locationAssignments: Array<Record<string, any>> = [];
  userPermissionGrants: Array<Record<string, any>> = [];
  platformPermissionGrants: Array<Record<string, any>> = [];
  platformManagerBusinessAssignments: Array<Record<string, any>> = [];
  permissionChangeLogs: Array<Record<string, any>> = [];
  postgresHealthy = true;

  async $connect(): Promise<void> {}
  async $disconnect(): Promise<void> {}

  async $queryRaw(): Promise<unknown> {
    if (!this.postgresHealthy) {
      throw new Error('Postgres unavailable');
    }
    return [{ '?column?': 1 }];
  }

  async $executeRaw(): Promise<number> {
    if (!this.postgresHealthy) {
      throw new Error('Postgres unavailable');
    }
    return 1;
  }

  async checkHealth(): Promise<{ status: 'up' | 'down'; latencyMs: number }> {
    return { status: this.postgresHealthy ? 'up' : 'down', latencyMs: 1 };
  }

  async $transaction<T>(
    arg: ((tx: this) => Promise<T>) | Array<Promise<unknown>>,
  ): Promise<T> {
    if (typeof arg === 'function') {
      return arg(this);
    }
    return (await Promise.all(arg)) as unknown as T;
  }

  user = {
    findUnique: async (args: {
      where: { id?: string; email?: string };
      select?: Record<string, any>;
      include?: Record<string, any>;
    }) => {
      const row = this.users.find(
        (u) =>
          (args.where.id && u.id === args.where.id) ||
          (args.where.email && u.email === args.where.email),
      );
      if (!row) return null;
      return this.hydrateUser(row, args.select, args.include);
    },
    findMany: async (args?: {
      where?: {
        status?: UserStatus;
        OR?: Array<Record<string, { contains?: string }>>;
        memberships?: {
          some?: { organizationId?: string; status?: MembershipStatus; role?: OrganizationRole };
        };
      };
      select?: Record<string, any>;
      include?: Record<string, any>;
      orderBy?: Record<string, 'asc' | 'desc'>;
    }) => {
      let rows = [...this.users];
      const w = args?.where;
      if (w?.status) {
        rows = rows.filter((u) => u.status === w.status);
      }
      if (w?.OR && w.OR.length > 0) {
        const needle = Object.values(w.OR[0] ?? {})[0]?.contains?.toLowerCase();
        if (needle) {
          rows = rows.filter(
            (u) =>
              u.name.toLowerCase().includes(needle) ||
              u.email.toLowerCase().includes(needle),
          );
        }
      }
      if (w?.memberships?.some) {
        const ms = w.memberships.some;
        rows = rows.filter((u) =>
          this.memberships.some(
            (m) =>
              m.userId === u.id &&
              (!ms.organizationId || m.organizationId === ms.organizationId) &&
              (!ms.status || m.status === ms.status) &&
              (!ms.role || m.role === ms.role),
          ),
        );
      }
      rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return rows.map((row) => this.hydrateUser(row, args?.select, args?.include));
    },
    create: async (args: {
      data: Partial<UserRow> & { email: string; name: string; passwordHash: string };
      select?: Record<string, unknown>;
    }) => {
      const now = new Date();
      const row: UserRow = {
        id: args.data.id ?? randomUUID(),
        email: args.data.email,
        name: args.data.name,
        passwordHash: args.data.passwordHash,
        isEmailVerified: args.data.isEmailVerified ?? false,
        emailVerifiedAt: args.data.emailVerifiedAt ?? null,
        mustChangePassword: args.data.mustChangePassword ?? false,
        passwordResetAt: args.data.passwordResetAt ?? null,
        sessionVersion: args.data.sessionVersion ?? 1,
        status: args.data.status ?? UserStatus.ACTIVE,
        lastLoginAt: args.data.lastLoginAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.users.push(row);
      return projectSelect(row as unknown as Record<string, unknown>, args.select);
    },
    update: async (args: {
      where: { id: string };
      data: Partial<UserRow> & { sessionVersion?: number | { increment: number } };
      select?: Record<string, unknown>;
    }) => {
      const row = this.users.find((u) => u.id === args.where.id);
      if (!row) throw new Error('User not found');
      const { sessionVersion, ...rest } = args.data;
      Object.assign(row, rest, { updatedAt: new Date() });
      if (typeof sessionVersion === 'number') {
        row.sessionVersion = sessionVersion;
      } else if (sessionVersion && typeof sessionVersion === 'object' && 'increment' in sessionVersion) {
        row.sessionVersion = (row.sessionVersion ?? 1) + sessionVersion.increment;
      }
      return projectSelect({ ...row, sessionVersion: row.sessionVersion ?? 1 } as unknown as Record<string, unknown>, args.select);
    },
  };

  private hydrateUser(
    row: UserRow,
    select?: Record<string, any>,
    include?: Record<string, any>,
  ): Record<string, any> {
    const membershipsFilter =
      select?.memberships?.where ?? include?.memberships?.where ?? undefined;
    const membershipsList = this.memberships
      .filter((m) => {
        if (m.userId !== row.id) return false;
        const sf = membershipsFilter?.status;
        if (typeof sf === 'string' && m.status !== sf) {
          return false;
        }
        if (typeof sf === 'object' && sf !== null) {
          if ('not' in sf && m.status === sf.not) return false;
          if ('in' in sf && Array.isArray(sf.in) && !sf.in.includes(m.status)) return false;
        }
        return true;
      })
      .map((m) => {
        const org = this.organizations.find((o) => o.id === m.organizationId);
        const locAssigns = this.locationAssignments
          .filter((a) => a.membershipId === m.id && a.isActive !== false)
          .map((a) => {
            const loc = this.locations.find((l) => l.id === a.locationId);
            return {
              ...a,
              location: loc ? { ...loc } : null,
            };
          });
        return {
          ...m,
          locationAccessMode: m.locationAccessMode ?? LocationAccessMode.ALL_LOCATIONS,
          organization: org ? { ...org } : null,
          locationAssignments: locAssigns,
        };
      });
    const grantsList = this.userPermissionGrants
      .filter((g) => g.userId === row.id)
      .map((g) => ({ ...g }));

    const normalizedRow = { ...row, sessionVersion: row.sessionVersion ?? 1 };
    if (select) {
      const projected = projectSelect(normalizedRow as unknown as Record<string, unknown>, select);
      if (select.memberships) {
        projected.memberships = membershipsList;
      }
      if (select.permissionGrants) {
        projected.permissionGrants = grantsList;
      }
      return projected;
    }
    return {
      ...normalizedRow,
      ...(include?.memberships ? { memberships: membershipsList } : {}),
      ...(include?.permissionGrants ? { permissionGrants: grantsList } : {}),
    };
  }

  private hydratePlatformAdmin(
    row: PlatformAdminRow,
    select?: Record<string, any>,
    include?: Record<string, any>,
  ): Record<string, any> {
    const grants = this.platformPermissionGrants
      .filter((g) => g.platformAdminId === row.id)
      .map((g) => ({ ...g }));
    const assignments = this.platformManagerBusinessAssignments
      .filter((a) => a.platformAdminId === row.id)
      .map((a) => {
        const org = this.organizations.find((o) => o.id === a.organizationId);
        return {
          ...a,
          organization: org ? { ...org } : null,
        };
      });
    const normalizedRow = { ...row, sessionVersion: row.sessionVersion ?? 1 };
    if (select) {
      const projected = projectSelect(normalizedRow as unknown as Record<string, unknown>, select);
      if (select.permissionGrants) projected.permissionGrants = grants;
      if (select.businessAssignments) projected.businessAssignments = assignments;
      return projected;
    }
    return {
      ...normalizedRow,
      ...(include?.permissionGrants ? { permissionGrants: grants } : {}),
      ...(include?.businessAssignments ? { businessAssignments: assignments } : {}),
    };
  }

  refreshSession = {
    findUnique: async (args: {
      where: { id?: string; tokenHash?: string };
      include?: { user?: { select?: Record<string, unknown> } };
    }) => {
      const row = this.refreshSessions.find(
        (s) =>
          (args.where.id && s.id === args.where.id) ||
          (args.where.tokenHash && s.tokenHash === args.where.tokenHash),
      );
      if (!row) return null;
      if (args.include?.user) {
        const user = this.users.find((u) => u.id === row.userId);
        return {
          ...row,
          user: user
            ? projectSelect(
                user as unknown as Record<string, unknown>,
                args.include.user.select,
              )
            : null,
        };
      }
      return { ...row };
    },
    create: async (args: { data: Partial<RefreshSessionRow> & { userId: string; tokenHash: string; familyId: string; expiresAt: Date } }) => {
      const now = new Date();
      const row: RefreshSessionRow = {
        id: args.data.id ?? randomUUID(),
        userId: args.data.userId,
        tokenHash: args.data.tokenHash,
        familyId: args.data.familyId,
        userAgent: args.data.userAgent ?? null,
        ipAddress: args.data.ipAddress ?? null,
        expiresAt: args.data.expiresAt,
        revokedAt: args.data.revokedAt ?? null,
        replacedBySessionId: args.data.replacedBySessionId ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.refreshSessions.push(row);
      return { ...row };
    },
    findMany: async (args: { where?: Record<string, any>; include?: Record<string, unknown>; take?: number }) => {
      const w = args.where ?? {};
      const rows = this.subscriptions
        .filter((s) => {
          if (!w.organizationId) return true;
          if (typeof w.organizationId === 'string') return s.organizationId === w.organizationId;
          if (Array.isArray(w.organizationId?.in)) {
            return w.organizationId.in.includes(s.organizationId);
          }
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, args.take ?? this.subscriptions.length);
      return rows.map((row) => {
        const plan = this.plans.find((p) => p.id === row.planId);
        return {
          ...row,
          plan: plan
            ? {
                ...plan,
                limits: this.planLimits.filter((l) => l.planId === plan.id),
              }
            : null,
        };
      });
    },
    count: async (args?: { where?: { status?: SubscriptionStatus } }) => {
      return this.subscriptions.filter(
        (s) => !args?.where?.status || s.status === args.where.status,
      ).length;
    },
    updateMany: async (args: {
      where: {
        id?: string;
        userId?: string;
        familyId?: string;
        tokenHash?: string;
        revokedAt?: null;
      };
      data: Partial<RefreshSessionRow>;
    }) => {
      let count = 0;
      for (const row of this.refreshSessions) {
        const matches =
          (!args.where.id || row.id === args.where.id) &&
          (!args.where.userId || row.userId === args.where.userId) &&
          (!args.where.familyId || row.familyId === args.where.familyId) &&
          (!args.where.tokenHash || row.tokenHash === args.where.tokenHash) &&
          (args.where.revokedAt === undefined || row.revokedAt === null);
        if (matches) {
          Object.assign(row, args.data, { updatedAt: new Date() });
          count++;
        }
      }
      return { count };
    },
  };

  passwordResetToken = {
    create: async (args: { data: Partial<PasswordResetTokenRow> & { userId: string; tokenHash: string; expiresAt: Date } }) => {
      const row: PasswordResetTokenRow = {
        id: randomUUID(),
        userId: args.data.userId,
        tokenHash: args.data.tokenHash,
        expiresAt: args.data.expiresAt,
        usedAt: null,
        requestedIp: args.data.requestedIp ?? null,
        createdAt: new Date(),
      };
      this.passwordResetTokens.push(row);
      return { ...row };
    },
    findUnique: async (args: { where: { tokenHash: string } }) => {
      const row = this.passwordResetTokens.find(
        (t) => t.tokenHash === args.where.tokenHash,
      );
      return row ? { ...row } : null;
    },
    update: async (args: { where: { id: string }; data: Partial<PasswordResetTokenRow> }) => {
      const row = this.passwordResetTokens.find((t) => t.id === args.where.id);
      if (!row) throw new Error('Token not found');
      Object.assign(row, args.data);
      return { ...row };
    },
    findMany: async (args: { where?: Record<string, any>; include?: Record<string, unknown>; take?: number }) => {
      const w = args.where ?? {};
      const rows = this.subscriptions
        .filter((s) => {
          if (!w.organizationId) return true;
          if (typeof w.organizationId === 'string') return s.organizationId === w.organizationId;
          if (Array.isArray(w.organizationId?.in)) {
            return w.organizationId.in.includes(s.organizationId);
          }
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, args.take ?? this.subscriptions.length);
      return rows.map((row) => {
        const plan = this.plans.find((p) => p.id === row.planId);
        return {
          ...row,
          plan: plan
            ? {
                ...plan,
                limits: this.planLimits.filter((l) => l.planId === plan.id),
              }
            : null,
        };
      });
    },
    count: async (args?: { where?: { status?: SubscriptionStatus } }) => {
      return this.subscriptions.filter(
        (s) => !args?.where?.status || s.status === args.where.status,
      ).length;
    },
    updateMany: async (args: {
      where: {
        id?: string;
        userId?: string;
        usedAt?: null;
        expiresAt?: { gt: Date };
      };
      data: Partial<PasswordResetTokenRow>;
    }) => {
      let count = 0;
      for (const row of this.passwordResetTokens) {
        const matches =
          (!args.where.id || row.id === args.where.id) &&
          (!args.where.userId || row.userId === args.where.userId) &&
          (args.where.usedAt === undefined || row.usedAt === null) &&
          (!args.where.expiresAt?.gt || row.expiresAt > args.where.expiresAt.gt);
        if (matches) {
          Object.assign(row, args.data);
          count++;
        }
      }
      return { count };
    },
  };

  emailVerificationToken = {
    create: async (args: { data: Partial<EmailVerificationTokenRow> & { userId: string; tokenHash: string; expiresAt: Date } }) => {
      const row: EmailVerificationTokenRow = {
        id: randomUUID(),
        userId: args.data.userId,
        tokenHash: args.data.tokenHash,
        expiresAt: args.data.expiresAt,
        usedAt: null,
        createdAt: new Date(),
      };
      this.emailVerificationTokens.push(row);
      return { ...row };
    },
    findUnique: async (args: { where: { tokenHash: string } }) => {
      const row = this.emailVerificationTokens.find(
        (t) => t.tokenHash === args.where.tokenHash,
      );
      return row ? { ...row } : null;
    },
    update: async (args: { where: { id: string }; data: Partial<EmailVerificationTokenRow> }) => {
      const row = this.emailVerificationTokens.find((t) => t.id === args.where.id);
      if (!row) throw new Error('Token not found');
      Object.assign(row, args.data);
      return { ...row };
    },
    findMany: async (args: { where?: Record<string, any>; include?: Record<string, unknown>; take?: number }) => {
      const w = args.where ?? {};
      const rows = this.subscriptions
        .filter((s) => {
          if (!w.organizationId) return true;
          if (typeof w.organizationId === 'string') return s.organizationId === w.organizationId;
          if (Array.isArray(w.organizationId?.in)) {
            return w.organizationId.in.includes(s.organizationId);
          }
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, args.take ?? this.subscriptions.length);
      return rows.map((row) => {
        const plan = this.plans.find((p) => p.id === row.planId);
        return {
          ...row,
          plan: plan
            ? {
                ...plan,
                limits: this.planLimits.filter((l) => l.planId === plan.id),
              }
            : null,
        };
      });
    },
    count: async (args?: { where?: { status?: SubscriptionStatus } }) => {
      return this.subscriptions.filter(
        (s) => !args?.where?.status || s.status === args.where.status,
      ).length;
    },
    updateMany: async (args: {
      where: {
        id?: string;
        userId?: string;
        usedAt?: null;
        expiresAt?: { gt: Date };
      };
      data: Partial<EmailVerificationTokenRow>;
    }) => {
      let count = 0;
      for (const row of this.emailVerificationTokens) {
        const matches =
          (!args.where.id || row.id === args.where.id) &&
          (!args.where.userId || row.userId === args.where.userId) &&
          (args.where.usedAt === undefined || row.usedAt === null) &&
          (!args.where.expiresAt?.gt || row.expiresAt > args.where.expiresAt.gt);
        if (matches) {
          Object.assign(row, args.data);
          count++;
        }
      }
      return { count };
    },
  };

  organization = {
    findUnique: async (args: {
      where: { id?: string; slug?: string };
      include?: Record<string, unknown>;
    }) => {
      const row = this.organizations.find(
        (o) =>
          (args.where.id && o.id === args.where.id) ||
          (args.where.slug && o.slug === args.where.slug),
      );
      if (!row) return null;
      if (args.include?._count) {
        return {
          ...row,
          _count: {
            memberships: this.memberships.filter((m) => m.organizationId === row.id).length,
            googleConnections: this.googleConnections.filter((g) => g.organizationId === row.id).length,
            googleAccounts: this.googleAccounts.filter((g) => g.organizationId === row.id).length,
            locations: this.locations.filter((l) => l.organizationId === row.id).length,
            reviews: this.reviews.filter((r) => r.organizationId === row.id).length,
            businessPosts: this.businessPosts.filter((p) => p.organizationId === row.id).length,
            businessMedia: this.businessMediaItems.filter((m) => m.organizationId === row.id).length,
            agencyClients: this.agencyClients.filter((c) => c.organizationId === row.id).length,
            subscriptions: this.subscriptions.filter((s) => s.organizationId === row.id).length,
          },
        };
      }
      return { ...row };
    },
    findFirst: async (args: { where: { slug?: string; id?: { not: string } } }) => {
      const row = this.organizations.find(
        (o) =>
          (!args.where.slug || o.slug === args.where.slug) &&
          (!args.where.id?.not || o.id !== args.where.id.not),
      );
      return row ? { ...row } : null;
    },
    findMany: async (args?: {
      where?: {
        id?: string | { in: string[] };
        status?: OrganizationStatus;
        type?: OrganizationType;
        OR?: Array<Record<string, { contains?: string }>>;
        googleConnections?: { some?: { status?: GoogleConnectionStatus } };
        locations?: { some?: Record<string, any> };
      };
      skip?: number;
      take?: number;
      include?: Record<string, unknown>;
    }) => {
      let rows = [...this.organizations];
      if (args?.where?.id) {
        if (typeof args.where.id === 'string') {
          rows = rows.filter((o) => o.id === args.where!.id);
        } else if (Array.isArray(args.where.id.in)) {
          rows = rows.filter((o) => (args.where!.id as { in: string[] }).in.includes(o.id));
        }
      }
      if (args?.where?.status) {
        rows = rows.filter((o) => o.status === args.where!.status);
      }
      if (args?.where?.type) {
        rows = rows.filter((o) => o.type === args.where!.type);
      }
      if (args?.where?.googleConnections?.some?.status) {
        const expectedStatus = args.where.googleConnections.some.status;
        rows = rows.filter((o) =>
          this.googleConnections.some(
            (c) => c.organizationId === o.id && c.status === expectedStatus,
          ),
        );
      }
      if (args?.where?.locations?.some?.OR) {
        const orClauses = args.where.locations.some.OR as Array<Record<string, { contains?: string }>>;
        const needle = Object.values(orClauses[0] ?? {})[0]?.contains?.toLowerCase();
        if (needle) {
          rows = rows.filter((o) =>
            this.locations.some(
              (l) =>
                l.organizationId === o.id &&
                (String(l.name ?? '').toLowerCase().includes(needle) ||
                  String(l.address ?? '').toLowerCase().includes(needle) ||
                  String(l.primaryCategory ?? '').toLowerCase().includes(needle)),
            ),
          );
        }
      }
      if (args?.where?.OR && args.where.OR.length > 0) {
        const needle = Object.values(args.where.OR[0] ?? {})[0]?.contains?.toLowerCase();
        if (needle) {
          rows = rows.filter(
            (o) =>
              o.name.toLowerCase().includes(needle) ||
              o.slug.toLowerCase().includes(needle) ||
              (o.category ?? '').toLowerCase().includes(needle) ||
              (o.contactEmail ?? '').toLowerCase().includes(needle) ||
              (o.city ?? '').toLowerCase().includes(needle),
          );
        }
      }
      const skip = args?.skip ?? 0;
      const take = args?.take ?? rows.length;
      return rows.slice(skip, skip + take).map((row) => {
        const activeSubs = this.subscriptions
          .filter(
            (s) =>
              s.organizationId === row.id &&
              [
                SubscriptionStatus.ACTIVE,
                SubscriptionStatus.TRIALING,
                SubscriptionStatus.PAST_DUE,
              ].includes(s.status),
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        const latestSub = activeSubs[0];
        const latestPlan = latestSub
          ? this.plans.find((p) => p.id === latestSub.planId)
          : null;
        return {
          ...row,
          ...(args?.include?.subscriptions
            ? {
                subscriptions: latestSub
                  ? [
                      {
                        id: latestSub.id,
                        status: latestSub.status,
                        currentPeriodEnd: latestSub.currentPeriodEnd,
                        plan: latestPlan ?? null,
                      },
                    ]
                  : [],
              }
            : {}),
          _count: {
            memberships: this.memberships.filter((m) => m.organizationId === row.id).length,
            googleConnections: this.googleConnections.filter((g) => g.organizationId === row.id).length,
            googleAccounts: this.googleAccounts.filter((g) => g.organizationId === row.id).length,
            locations: this.locations.filter((l) => l.organizationId === row.id).length,
            reviews: this.reviews.filter((r) => r.organizationId === row.id).length,
            subscriptions: this.subscriptions.filter((s) => s.organizationId === row.id).length,
          },
        };
      });
    },
    count: async (args?: {
      where?: {
        id?: string | { in: string[] };
        status?: OrganizationStatus;
        type?: OrganizationType;
        OR?: Array<Record<string, { contains?: string }>>;
        googleConnections?: { some?: { status?: GoogleConnectionStatus } };
        locations?: { some?: Record<string, any> };
      };
    }) => {
      let rows = this.organizations;
      if (args?.where?.id) {
        if (typeof args.where.id === 'string') {
          rows = rows.filter((o) => o.id === args.where!.id);
        } else if (Array.isArray(args.where.id.in)) {
          rows = rows.filter((o) => (args.where!.id as { in: string[] }).in.includes(o.id));
        }
      }
      if (args?.where?.status) {
        rows = rows.filter((o) => o.status === args.where!.status);
      }
      if (args?.where?.type) {
        rows = rows.filter((o) => o.type === args.where!.type);
      }
      if (args?.where?.googleConnections?.some?.status) {
        const expectedStatus = args.where.googleConnections.some.status;
        rows = rows.filter((o) =>
          this.googleConnections.some(
            (c) => c.organizationId === o.id && c.status === expectedStatus,
          ),
        );
      }
      if (args?.where?.locations?.some?.OR) {
        const orClauses = args.where.locations.some.OR as Array<Record<string, { contains?: string }>>;
        const needle = Object.values(orClauses[0] ?? {})[0]?.contains?.toLowerCase();
        if (needle) {
          rows = rows.filter((o) =>
            this.locations.some(
              (l) =>
                l.organizationId === o.id &&
                (String(l.name ?? '').toLowerCase().includes(needle) ||
                  String(l.address ?? '').toLowerCase().includes(needle) ||
                  String(l.primaryCategory ?? '').toLowerCase().includes(needle)),
            ),
          );
        }
      }
      if (args?.where?.OR && args.where.OR.length > 0) {
        const needle = Object.values(args.where.OR[0] ?? {})[0]?.contains?.toLowerCase();
        if (needle) {
          rows = rows.filter(
            (o) =>
              o.name.toLowerCase().includes(needle) ||
              o.slug.toLowerCase().includes(needle) ||
              (o.category ?? '').toLowerCase().includes(needle) ||
              (o.contactEmail ?? '').toLowerCase().includes(needle) ||
              (o.city ?? '').toLowerCase().includes(needle),
          );
        }
      }
      return rows.length;
    },
    create: async (args: {
      data: {
        name: string;
        slug: string;
        type?: OrganizationType;
        status?: OrganizationStatus;
        category?: string | null;
        contactName?: string | null;
        contactEmail?: string | null;
        contactPhone?: string | null;
        websiteUrl?: string | null;
        city?: string | null;
        country?: string | null;
        notes?: string | null;
      };
    }) => {
      const now = new Date();
      const row: OrganizationRow = {
        id: randomUUID(),
        name: args.data.name,
        slug: args.data.slug,
        type: args.data.type ?? OrganizationType.BUSINESS,
        status: args.data.status ?? OrganizationStatus.ACTIVE,
        category: args.data.category ?? null,
        contactName: args.data.contactName ?? null,
        contactEmail: args.data.contactEmail ?? null,
        contactPhone: args.data.contactPhone ?? null,
        websiteUrl: args.data.websiteUrl ?? null,
        city: args.data.city ?? null,
        country: args.data.country ?? null,
        notes: args.data.notes ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.organizations.push(row);
      return { ...row };
    },
    update: async (args: { where: { id: string }; data: Partial<OrganizationRow> }) => {
      const row = this.organizations.find((o) => o.id === args.where.id);
      if (!row) throw new Error('Organization not found');
      Object.assign(row, args.data, { updatedAt: new Date() });
      return { ...row };
    },
  };

  organizationMembership = {
    findUnique: async (args: {
      where: { organizationId_userId: { organizationId: string; userId: string } };
      include?: Record<string, unknown>;
      select?: Record<string, unknown>;
    }) => {
      const row = this.memberships.find(
        (m) =>
          m.organizationId === args.where.organizationId_userId.organizationId &&
          m.userId === args.where.organizationId_userId.userId,
      );
      if (!row) return null;
      const org = this.organizations.find((o) => o.id === row.organizationId);
      return {
        ...row,
        organization: org ? { ...org } : null,
      };
    },
    findFirst: async (args: { where: { id?: string; organizationId?: string; userId?: string } }) => {
      const row = this.memberships.find(
        (m) =>
          (!args.where.id || m.id === args.where.id) &&
          (!args.where.organizationId || m.organizationId === args.where.organizationId) &&
          (!args.where.userId || m.userId === args.where.userId),
      );
      return row ? { ...row } : null;
    },
    findMany: async (args: {
      where: {
        organizationId?: string;
        userId?: string;
        status?: MembershipStatus;
        organization?: { status?: OrganizationStatus };
      };
      include?: Record<string, unknown>;
    }) => {
      const rows = this.memberships.filter((m) => {
        if (args.where.organizationId && m.organizationId !== args.where.organizationId) {
          return false;
        }
        if (args.where.userId && m.userId !== args.where.userId) {
          return false;
        }
        if (args.where.status && m.status !== args.where.status) {
          return false;
        }
        if (args.where.organization?.status) {
          const org = this.organizations.find((o) => o.id === m.organizationId);
          if (!org || org.status !== args.where.organization.status) {
            return false;
          }
        }
        return true;
      });
      return rows.map((row) => {
        const user = this.users.find((u) => u.id === row.userId);
        const org = this.organizations.find((o) => o.id === row.organizationId);
        return {
          ...row,
          user: user
            ? { id: user.id, name: user.name, email: user.email, status: user.status }
            : null,
          organization: org ? { ...org } : null,
        };
      });
    },
    count: async (args: {
      where: {
        organizationId?: string;
        role?: OrganizationRole;
        status?: MembershipStatus;
        id?: { not: string };
      };
    }) => {
      return this.memberships.filter((m) => {
        if (args.where.organizationId && m.organizationId !== args.where.organizationId) return false;
        if (args.where.role && m.role !== args.where.role) return false;
        if (args.where.status && m.status !== args.where.status) return false;
        if (args.where.id?.not && m.id === args.where.id.not) return false;
        return true;
      }).length;
    },
    create: async (args: { data: Partial<OrganizationMembershipRow> & { organizationId: string; userId: string } }) => {
      const now = new Date();
      const row: OrganizationMembershipRow = {
        id: randomUUID(),
        organizationId: args.data.organizationId,
        userId: args.data.userId,
        role: args.data.role ?? OrganizationRole.VIEWER,
        status: args.data.status ?? MembershipStatus.ACTIVE,
        locationAccessMode: args.data.locationAccessMode ?? LocationAccessMode.ALL_LOCATIONS,
        invitedByUserId: args.data.invitedByUserId ?? null,
        invitedAt: args.data.invitedAt ?? null,
        joinedAt: args.data.joinedAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.memberships.push(row);
      const user = this.users.find((u) => u.id === row.userId);
      return {
        ...row,
        user: user
          ? { id: user.id, email: user.email, name: user.name, status: user.status }
          : null,
      };
    },
    update: async (args: { where: { id: string }; data: Partial<OrganizationMembershipRow> }) => {
      const row = this.memberships.find((m) => m.id === args.where.id);
      if (!row) throw new Error('Membership not found');
      Object.assign(row, args.data, { updatedAt: new Date() });
      const user = this.users.find((u) => u.id === row.userId);
      const org = this.organizations.find((o) => o.id === row.organizationId);
      return {
        ...row,
        user: user
          ? { id: user.id, email: user.email, name: user.name, status: user.status }
          : null,
        organization: org ? { ...org } : null,
      };
    },
    updateMany: async (args: {
      where: {
        userId?: string;
        organizationId?: string | { notIn: string[] };
        status?: MembershipStatus | { not: MembershipStatus };
      };
      data: Partial<OrganizationMembershipRow>;
    }) => {
      let count = 0;
      for (const row of this.memberships) {
        if (args.where.userId && row.userId !== args.where.userId) continue;
        if (typeof args.where.organizationId === 'string' && row.organizationId !== args.where.organizationId) continue;
        if (
          typeof args.where.organizationId === 'object' &&
          args.where.organizationId?.notIn &&
          args.where.organizationId.notIn.includes(row.organizationId)
        ) {
          continue;
        }
        if (typeof args.where.status === 'string' && row.status !== args.where.status) continue;
        if (typeof args.where.status === 'object' && args.where.status?.not && row.status === args.where.status.not) continue;
        Object.assign(row, args.data, { updatedAt: new Date() });
        count++;
      }
      return { count };
    },
    upsert: async (args: {
      where: { organizationId_userId: { organizationId: string; userId: string } };
      create: Partial<OrganizationMembershipRow> & { organizationId: string; userId: string };
      update: Partial<OrganizationMembershipRow>;
    }) => {
      const existing = this.memberships.find(
        (m) =>
          m.organizationId === args.where.organizationId_userId.organizationId &&
          m.userId === args.where.organizationId_userId.userId,
      );
      if (existing) {
        Object.assign(existing, args.update, { updatedAt: new Date() });
        return { ...existing };
      }
      return this.organizationMembership.create({ data: args.create });
    },
  };

  platformAdmin = {
    findUnique: async (args: {
      where: { id?: string; email?: string };
      select?: Record<string, any>;
      include?: Record<string, any>;
    }) => {
      const row = this.platformAdmins.find(
        (a) =>
          (args.where.id && a.id === args.where.id) ||
          (args.where.email && a.email === args.where.email),
      );
      return row ? this.hydratePlatformAdmin(row, args.select, args.include) : null;
    },
    findMany: async (args?: {
      where?: {
        role?: PlatformRole;
        status?: PlatformAdminStatus;
        OR?: Array<Record<string, { contains?: string }>>;
        businessAssignments?: { some?: { organizationId?: string } };
      };
      select?: Record<string, any>;
      include?: Record<string, any>;
    }) => {
      let rows = [...this.platformAdmins];
      const w = args?.where;
      if (w?.role) rows = rows.filter((a) => a.role === w.role);
      if (w?.status) rows = rows.filter((a) => a.status === w.status);
      if (w?.OR && w.OR.length > 0) {
        const needle = Object.values(w.OR[0] ?? {})[0]?.contains?.toLowerCase();
        if (needle) {
          rows = rows.filter(
            (a) =>
              a.name.toLowerCase().includes(needle) ||
              a.email.toLowerCase().includes(needle),
          );
        }
      }
      if (w?.businessAssignments?.some?.organizationId) {
        const orgId = w.businessAssignments.some.organizationId;
        rows = rows.filter((a) =>
          this.platformManagerBusinessAssignments.some(
            (ba) => ba.platformAdminId === a.id && ba.organizationId === orgId,
          ),
        );
      }
      rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return rows.map((row) =>
        this.hydratePlatformAdmin(row, args?.select, args?.include),
      );
    },
    create: async (args: {
      data: Partial<PlatformAdminRow> & {
        email: string;
        name: string;
        passwordHash: string;
        role: PlatformRole;
      };
      select?: Record<string, unknown>;
    }) => {
      const now = new Date();
      const row: PlatformAdminRow = {
        id: args.data.id ?? randomUUID(),
        email: args.data.email,
        name: args.data.name,
        passwordHash: args.data.passwordHash,
        role: args.data.role,
        status: args.data.status ?? PlatformAdminStatus.ACTIVE,
        mustChangePassword: args.data.mustChangePassword ?? false,
        passwordResetAt: args.data.passwordResetAt ?? null,
        sessionVersion: args.data.sessionVersion ?? 1,
        lastLoginAt: args.data.lastLoginAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.platformAdmins.push(row);
      return projectSelect(row as unknown as Record<string, unknown>, args.select);
    },
    update: async (args: {
      where: { id: string };
      data: Partial<PlatformAdminRow> & { sessionVersion?: number | { increment: number } };
      select?: Record<string, unknown>;
    }) => {
      const row = this.platformAdmins.find((a) => a.id === args.where.id);
      if (!row) throw new Error('PlatformAdmin not found');
      const { sessionVersion, ...rest } = args.data;
      Object.assign(row, rest, { updatedAt: new Date() });
      if (typeof sessionVersion === 'number') {
        row.sessionVersion = sessionVersion;
      } else if (sessionVersion && typeof sessionVersion === 'object' && 'increment' in sessionVersion) {
        row.sessionVersion = (row.sessionVersion ?? 1) + sessionVersion.increment;
      }
      return projectSelect({ ...row, sessionVersion: row.sessionVersion ?? 1 } as unknown as Record<string, unknown>, args.select);
    },
    count: async (args?: { where?: { role?: PlatformRole; status?: PlatformAdminStatus } }) => {
      return this.platformAdmins.filter(
        (a) =>
          (!args?.where?.role || a.role === args.where.role) &&
          (!args?.where?.status || a.status === args.where.status),
      ).length;
    },
  };

  platformRefreshSession = {
    findUnique: async (args: { where: { id: string }; include?: Record<string, unknown> }) => {
      const row = this.platformRefreshSessions.find((s) => s.id === args.where.id);
      if (!row) return null;
      const admin = this.platformAdmins.find((a) => a.id === row.platformAdminId);
      return {
        ...row,
        platformAdmin: admin ? { ...admin } : null,
      };
    },
    create: async (args: { data: Partial<PlatformRefreshSessionRow> & { platformAdminId: string; tokenHash: string; familyId: string; expiresAt: Date } }) => {
      const now = new Date();
      const row: PlatformRefreshSessionRow = {
        id: args.data.id ?? randomUUID(),
        platformAdminId: args.data.platformAdminId,
        tokenHash: args.data.tokenHash,
        familyId: args.data.familyId,
        userAgent: args.data.userAgent ?? null,
        ipAddress: args.data.ipAddress ?? null,
        expiresAt: args.data.expiresAt,
        revokedAt: null,
        replacedBySessionId: null,
        createdAt: now,
        updatedAt: now,
      };
      this.platformRefreshSessions.push(row);
      return { ...row };
    },
    findMany: async (args: { where?: Record<string, any>; include?: Record<string, unknown>; take?: number }) => {
      const w = args.where ?? {};
      const rows = this.subscriptions
        .filter((s) => {
          if (!w.organizationId) return true;
          if (typeof w.organizationId === 'string') return s.organizationId === w.organizationId;
          if (Array.isArray(w.organizationId?.in)) {
            return w.organizationId.in.includes(s.organizationId);
          }
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, args.take ?? this.subscriptions.length);
      return rows.map((row) => {
        const plan = this.plans.find((p) => p.id === row.planId);
        return {
          ...row,
          plan: plan
            ? {
                ...plan,
                limits: this.planLimits.filter((l) => l.planId === plan.id),
              }
            : null,
        };
      });
    },
    count: async (args?: { where?: { status?: SubscriptionStatus } }) => {
      return this.subscriptions.filter(
        (s) => !args?.where?.status || s.status === args.where.status,
      ).length;
    },
    updateMany: async (args: {
      where: {
        id?: string;
        platformAdminId?: string;
        familyId?: string;
        tokenHash?: string;
        revokedAt?: null;
      };
      data: Partial<PlatformRefreshSessionRow>;
    }) => {
      let count = 0;
      for (const row of this.platformRefreshSessions) {
        const matches =
          (!args.where.id || row.id === args.where.id) &&
          (!args.where.platformAdminId || row.platformAdminId === args.where.platformAdminId) &&
          (!args.where.familyId || row.familyId === args.where.familyId) &&
          (!args.where.tokenHash || row.tokenHash === args.where.tokenHash) &&
          (args.where.revokedAt === undefined || row.revokedAt === null);
        if (matches) {
          Object.assign(row, args.data, { updatedAt: new Date() });
          count++;
        }
      }
      return { count };
    },
  };

  platformConfig = {
    findMany: async () => [...this.platformConfigs],
    findUnique: async (args: { where: { key: string } }) => {
      const row = this.platformConfigs.find((c) => c.key === args.where.key);
      return row ? { ...row } : null;
    },
    create: async (args: {
      data: {
        key: string;
        value: string;
        description?: string | null;
        isPublic?: boolean;
        updatedByAdmin?: { connect: { id: string } };
      };
    }) => {
      if (this.platformConfigs.some((c) => c.key === args.data.key)) {
        const err = new Error('Unique constraint failed') as Error & { code: string };
        err.code = 'P2002';
        throw err;
      }
      const now = new Date();
      const row: PlatformConfigRow = {
        id: randomUUID(),
        key: args.data.key,
        value: args.data.value,
        description: args.data.description ?? null,
        isPublic: args.data.isPublic ?? false,
        updatedByAdminId: args.data.updatedByAdmin?.connect.id ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.platformConfigs.push(row);
      return { ...row };
    },
    upsert: async (args: {
      where: { key: string };
      create: Partial<PlatformConfigRow> & { key: string; value: string };
      update: Partial<PlatformConfigRow>;
    }) => {
      const existing = this.platformConfigs.find((c) => c.key === args.where.key);
      if (existing) {
        Object.assign(existing, args.update, { updatedAt: new Date() });
        return { ...existing };
      }
      const now = new Date();
      const row: PlatformConfigRow = {
        id: randomUUID(),
        key: args.create.key,
        value: args.create.value,
        description: args.create.description ?? null,
        isPublic: args.create.isPublic ?? false,
        updatedByAdminId: args.create.updatedByAdminId ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.platformConfigs.push(row);
      return { ...row };
    },
  };

  plan = {
    findMany: async (args?: { where?: { isActive?: boolean } }) => {
      let rows = [...this.plans];
      if (args?.where?.isActive !== undefined) {
        rows = rows.filter((p) => p.isActive === args.where!.isActive);
      }
      return rows.map((p) => ({
        ...p,
        limits: this.planLimits.filter((l) => l.planId === p.id),
      }));
    },
    findUnique: async (args: { where: { id?: string; code?: string } }) => {
      const row = this.plans.find(
        (p) =>
          (args.where.id && p.id === args.where.id) ||
          (args.where.code && p.code === args.where.code),
      );
      return row ? { ...row } : null;
    },
    findUniqueOrThrow: async (args: { where: { id: string } }) => {
      const row = this.plans.find((p) => p.id === args.where.id);
      if (!row) throw new Error('Plan not found');
      return {
        ...row,
        limits: this.planLimits.filter((l) => l.planId === row.id),
      };
    },
    create: async (args: { data: Partial<PlanRow> & { code: string; name: string } }) => {
      const now = new Date();
      const row: PlanRow = {
        id: randomUUID(),
        code: args.data.code,
        name: args.data.name,
        description: args.data.description ?? null,
        interval: args.data.interval ?? PlanInterval.MONTHLY,
        amountPaise: args.data.amountPaise ?? 0,
        currency: args.data.currency ?? 'INR',
        trialDays: args.data.trialDays ?? 0,
        isActive: args.data.isActive ?? true,
        isDefault: args.data.isDefault ?? false,
        createdAt: now,
        updatedAt: now,
      };
      this.plans.push(row);
      return { ...row };
    },
  };

  planLimit = {
    createMany: async (args: { data: Array<{ planId: string; metricType: UsageMetricType; limitValue: number | null; isUnlimited: boolean }> }) => {
      const now = new Date();
      for (const item of args.data) {
        this.planLimits.push({
          id: randomUUID(),
          planId: item.planId,
          metricType: item.metricType,
          limitValue: item.limitValue,
          isUnlimited: item.isUnlimited,
          createdAt: now,
          updatedAt: now,
        });
      }
      return { count: args.data.length };
    },
  };

  subscription = {
    findFirst: async (args: {
      where: { organizationId: string; status?: { in: SubscriptionStatus[] } };
    }) => {
      const rows = this.subscriptions.filter(
        (s) =>
          s.organizationId === args.where.organizationId &&
          (!args.where.status?.in || args.where.status.in.includes(s.status)),
      );
      const row = rows.at(-1);
      if (!row) return null;
      const plan = this.plans.find((p) => p.id === row.planId);
      return {
        ...row,
        plan: plan
          ? {
              ...plan,
              limits: this.planLimits.filter((l) => l.planId === plan.id),
            }
          : null,
      };
    },
    findUnique: async (args: { where: { id: string } }) => {
      const row = this.subscriptions.find((s) => s.id === args.where.id);
      if (!row) return null;
      const plan = this.plans.find((p) => p.id === row.planId);
      return {
        ...row,
        plan: plan
          ? {
              ...plan,
              limits: this.planLimits.filter((l) => l.planId === plan.id),
            }
          : null,
      };
    },
    create: async (args: { data: Partial<SubscriptionRow> & { organizationId: string; planId: string; startDate: Date; currentPeriodStart: Date; currentPeriodEnd: Date } }) => {
      const now = new Date();
      const row: SubscriptionRow = {
        id: randomUUID(),
        organizationId: args.data.organizationId,
        planId: args.data.planId,
        status: args.data.status ?? SubscriptionStatus.TRIALING,
        startDate: args.data.startDate,
        endDate: args.data.endDate ?? null,
        trialStartDate: args.data.trialStartDate ?? null,
        trialEndDate: args.data.trialEndDate ?? null,
        currentPeriodStart: args.data.currentPeriodStart,
        currentPeriodEnd: args.data.currentPeriodEnd,
        canceledAt: args.data.canceledAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.subscriptions.push(row);
      const plan = this.plans.find((p) => p.id === row.planId);
      return {
        ...row,
        plan: plan
          ? {
              ...plan,
              limits: this.planLimits.filter((l) => l.planId === plan.id),
            }
          : null,
      };
    },
    findMany: async (args: { where?: Record<string, any>; include?: Record<string, unknown>; take?: number }) => {
      const w = args.where ?? {};
      const rows = this.subscriptions
        .filter((s) => {
          if (!w.organizationId) return true;
          if (typeof w.organizationId === 'string') return s.organizationId === w.organizationId;
          if (Array.isArray(w.organizationId?.in)) {
            return w.organizationId.in.includes(s.organizationId);
          }
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, args.take ?? this.subscriptions.length);
      return rows.map((row) => {
        const plan = this.plans.find((p) => p.id === row.planId);
        return {
          ...row,
          plan: plan
            ? {
                ...plan,
                limits: this.planLimits.filter((l) => l.planId === plan.id),
              }
            : null,
        };
      });
    },
    count: async (args?: { where?: { status?: SubscriptionStatus } }) => {
      return this.subscriptions.filter(
        (s) => !args?.where?.status || s.status === args.where.status,
      ).length;
    },
    updateMany: async (args: {
      where: { organizationId: string; status?: { in: SubscriptionStatus[] } };
      data: Partial<SubscriptionRow>;
    }) => {
      let count = 0;
      for (const row of this.subscriptions) {
        if (
          row.organizationId === args.where.organizationId &&
          (!args.where.status?.in || args.where.status.in.includes(row.status))
        ) {
          Object.assign(row, args.data, { updatedAt: new Date() });
          count++;
        }
      }
      return { count };
    },
  };

  usageRecord = {
    findMany: async (args: {
      where: { organizationId: string; periodStart: Date; periodEnd: Date };
    }) => {
      return this.usageRecords.filter(
        (r) =>
          r.organizationId === args.where.organizationId &&
          r.periodStart.getTime() === args.where.periodStart.getTime() &&
          r.periodEnd.getTime() === args.where.periodEnd.getTime(),
      );
    },
    findUnique: async (args: {
      where: {
        organizationId_metricType_periodStart_periodEnd: {
          organizationId: string;
          metricType: UsageMetricType;
          periodStart: Date;
          periodEnd: Date;
        };
      };
    }) => {
      const k = args.where.organizationId_metricType_periodStart_periodEnd;
      return (
        this.usageRecords.find(
          (r) =>
            r.organizationId === k.organizationId &&
            r.metricType === k.metricType &&
            r.periodStart.getTime() === k.periodStart.getTime() &&
            r.periodEnd.getTime() === k.periodEnd.getTime(),
        ) ?? null
      );
    },
    upsert: async (args: {
      where: {
        organizationId_metricType_periodStart_periodEnd: {
          organizationId: string;
          metricType: UsageMetricType;
          periodStart: Date;
          periodEnd: Date;
        };
      };
      create: {
        organizationId: string;
        subscriptionId: string | null;
        metricType: UsageMetricType;
        periodStart: Date;
        periodEnd: Date;
        quantity: number;
      };
      update: { quantity: { increment: number } };
    }) => {
      const k = args.where.organizationId_metricType_periodStart_periodEnd;
      const existing = this.usageRecords.find(
        (r) =>
          r.organizationId === k.organizationId &&
          r.metricType === k.metricType &&
          r.periodStart.getTime() === k.periodStart.getTime() &&
          r.periodEnd.getTime() === k.periodEnd.getTime(),
      );
      if (existing) {
        existing.quantity += args.update.quantity.increment;
        existing.updatedAt = new Date();
        return { ...existing };
      }
      const now = new Date();
      const row: UsageRecordRow = {
        id: randomUUID(),
        organizationId: args.create.organizationId,
        subscriptionId: args.create.subscriptionId,
        metricType: args.create.metricType,
        periodStart: args.create.periodStart,
        periodEnd: args.create.periodEnd,
        quantity: args.create.quantity,
        createdAt: now,
        updatedAt: now,
      };
      this.usageRecords.push(row);
      return { ...row };
    },
    update: async (args: {
      where: { id: string };
      data: { quantity: number };
    }) => {
      const existing = this.usageRecords.find((r) => r.id === args.where.id);
      if (!existing) throw new Error('UsageRecord not found');
      existing.quantity = args.data.quantity;
      existing.updatedAt = new Date();
      return { ...existing };
    },
  };

  outboxEvent = {
    findUnique: async (args: { where: { id: string } }) =>
      this.outboxEvents.find((e) => e.id === args.where.id) ?? null,
    findMany: async (args?: {
      where?: {
        eventType?: string;
        status?: OutboxStatus;
        createdAt?: { lte?: Date };
      };
      take?: number;
    }) => {
      const rows = this.outboxEvents.filter((e) => {
        if (args?.where?.eventType && e.eventType !== args.where.eventType) {
          return false;
        }
        if (args?.where?.status && e.status !== args.where.status) {
          return false;
        }
        if (
          args?.where?.createdAt?.lte &&
          new Date(e.createdAt).getTime() > args.where.createdAt.lte.getTime()
        ) {
          return false;
        }
        return true;
      });
      return typeof args?.take === 'number' ? rows.slice(0, args.take) : rows;
    },
    create: async (args: { data: Record<string, any> }) => {
      if (this.outboxEvents.some((e) => e.id === args.data.id)) {
        throw new Error('Unique constraint failed on OutboxEvent.id');
      }
      const row = {
        id: args.data.id ?? randomUUID(),
        status: args.data.status ?? OutboxStatus.PENDING,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...args.data,
      };
      this.outboxEvents.push(row);
      return { ...row };
    },
    update: async (args: { where: { id: string }; data: Record<string, any> }) => {
      const existing = this.outboxEvents.find((e) => e.id === args.where.id);
      if (!existing) throw new Error('OutboxEvent not found');
      Object.assign(existing, args.data, { updatedAt: new Date() });
      return { ...existing };
    },
  };

  googleConnection = {
    findMany: async (args?: { where?: Record<string, any>; select?: Record<string, unknown> }) => {
      const w = args?.where ?? {};
      return this.googleConnections
        .filter((c) => {
          if (w.organizationId) {
            if (typeof w.organizationId === 'string' && c.organizationId !== w.organizationId) {
              return false;
            }
            if (
              typeof w.organizationId === 'object' &&
              Array.isArray(w.organizationId.in) &&
              !w.organizationId.in.includes(c.organizationId)
            ) {
              return false;
            }
          }
          if (w.status && c.status !== w.status) return false;
          return true;
        })
        .map((c) => ({
          ...projectSelect(c, args?.select),
          ...(!args?.select || args.select._count
            ? {
                _count: {
                  googleAccounts: this.googleAccounts.filter((a) => a.googleConnectionId === c.id)
                    .length,
                },
              }
            : {}),
        }));
    },
    findFirst: async () => null,
    findUnique: async (args: {
      where: {
        id?: string;
        organizationId_googleSubjectId?: {
          organizationId: string;
          googleSubjectId: string;
        };
      };
      select?: Record<string, unknown>;
    }) => {
      const row = this.googleConnections.find((c) => {
        if (args.where.id) return c.id === args.where.id;
        if (args.where.organizationId_googleSubjectId) {
          return (
            c.organizationId === args.where.organizationId_googleSubjectId.organizationId &&
            c.googleSubjectId === args.where.organizationId_googleSubjectId.googleSubjectId
          );
        }
        return false;
      });
      return row ? projectSelect(row, args.select) : null;
    },
    upsert: async (args: {
      where: {
        organizationId_googleSubjectId: {
          organizationId: string;
          googleSubjectId: string;
        };
      };
      create: Record<string, any>;
      update: Record<string, any>;
      select?: Record<string, unknown>;
    }) => {
      const existing = this.googleConnections.find(
        (c) =>
          c.organizationId === args.where.organizationId_googleSubjectId.organizationId &&
          c.googleSubjectId === args.where.organizationId_googleSubjectId.googleSubjectId,
      );
      if (existing) {
        Object.assign(existing, args.update, { updatedAt: new Date() });
        return projectSelect(existing, args.select);
      }
      const now = new Date();
      const row = {
        id: randomUUID(),
        createdAt: now,
        updatedAt: now,
        ...args.create,
      };
      this.googleConnections.push(row);
      return projectSelect(row, args.select);
    },
    count: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      return this.googleConnections.filter(
        (c) =>
          (!w.organizationId ||
            (typeof w.organizationId === 'string'
              ? c.organizationId === w.organizationId
              : w.organizationId.in?.includes(c.organizationId))) &&
          (!w.status || c.status === w.status),
      ).length;
    },
  };

  googleAccount = {
    findMany: async (args?: { where?: Record<string, any>; select?: Record<string, unknown> }) => {
      const w = args?.where ?? {};
      return this.googleAccounts
        .filter((a) => {
          if (w.organizationId) {
            if (typeof w.organizationId === 'string' && a.organizationId !== w.organizationId) {
              return false;
            }
            if (
              typeof w.organizationId === 'object' &&
              Array.isArray(w.organizationId.in) &&
              !w.organizationId.in.includes(a.organizationId)
            ) {
              return false;
            }
          }
          if (w.status && a.status !== w.status) return false;
          return true;
        })
        .map((a) => ({
          ...projectSelect(a, args?.select),
          ...(!args?.select || args.select._count
            ? {
                _count: {
                  locations: this.locations.filter((l) => l.googleAccountId === a.id).length,
                },
              }
            : {}),
        }));
    },
    groupBy: async () => [],
    count: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      return this.googleAccounts.filter(
        (a) =>
          (!w.organizationId ||
            (typeof w.organizationId === 'string'
              ? a.organizationId === w.organizationId
              : w.organizationId.in?.includes(a.organizationId))) &&
          (!w.status || a.status === w.status),
      ).length;
    },
  };

  location = {
    findMany: async (args?: { where?: Record<string, any>; skip?: number; take?: number }) => {
      const w = args?.where ?? {};
      const filtered = this.locations.filter((l) => {
        if (w.id) {
          if (typeof w.id === 'string' && l.id !== w.id) return false;
          if (typeof w.id === 'object' && Array.isArray(w.id.in) && !w.id.in.includes(l.id)) {
            return false;
          }
        }
        if (w.organizationId) {
          if (typeof w.organizationId === 'string' && l.organizationId !== w.organizationId) {
            return false;
          }
          if (
            typeof w.organizationId === 'object' &&
            Array.isArray(w.organizationId.in) &&
            !w.organizationId.in.includes(l.organizationId)
          ) {
            return false;
          }
        }
        if (w.organization?.status) {
          const org = this.organizations.find((o) => o.id === l.organizationId);
          if (!org || org.status !== w.organization.status) return false;
        }
        if (w.googleAccount?.googleConnection?.status) {
          const acc = this.googleAccounts.find((a) => a.id === l.googleAccountId);
          const conn = acc
            ? this.googleConnections.find((c) => c.id === acc.googleConnectionId)
            : null;
          if (!conn || conn.status !== w.googleAccount.googleConnection.status) {
            return false;
          }
        }
        if (w.googleAccountId && l.googleAccountId !== w.googleAccountId) return false;
        if (w.isActive !== undefined && l.isActive !== w.isActive) return false;
        if (w.OR && Array.isArray(w.OR)) {
          const needle = Object.values(w.OR[0] ?? {})[0]?.contains?.toLowerCase?.();
          if (needle) {
            const org = this.organizations.find((o) => o.id === l.organizationId);
            const matches =
              String(l.name ?? '').toLowerCase().includes(needle) ||
              String(l.address ?? '').toLowerCase().includes(needle) ||
              String(l.primaryCategory ?? '').toLowerCase().includes(needle) ||
              String(org?.name ?? '').toLowerCase().includes(needle);
            if (!matches) return false;
          }
        }
        return true;
      });
      const skip = args?.skip ?? 0;
      const take = args?.take ?? filtered.length;
      return filtered.slice(skip, skip + take).map((l) => {
        const acc = this.googleAccounts.find((a) => a.id === l.googleAccountId) ?? null;
        const conn = acc
          ? this.googleConnections.find((c) => c.id === acc.googleConnectionId) ?? null
          : null;
        return {
          ...l,
          organization: this.organizations.find((o) => o.id === l.organizationId) ?? null,
          googleAccount: acc ? { ...acc, googleConnection: conn } : null,
          agencyClient: l.agencyClientId
            ? this.agencyClients.find((c) => c.id === l.agencyClientId) ?? null
            : null,
          _count: {
            reviews: this.reviews.filter((r) => r.locationId === l.id).length,
            mediaItems: this.businessMediaItems.filter((m) => m.locationId === l.id).length,
            posts: this.businessPosts.filter((p) => p.locationId === l.id).length,
          },
        };
      });
    },
    findFirst: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      const row = this.locations.find(
        (l) =>
          (!w.id || l.id === w.id) &&
          (!w.organizationId || l.organizationId === w.organizationId),
      );
      if (!row) return null;
      return {
        ...row,
        googleAccount:
          this.googleAccounts.find((a) => a.id === row.googleAccountId) ?? null,
        agencyClient: row.agencyClientId
          ? (this.agencyClients.find((c) => c.id === row.agencyClientId) ?? null)
          : null,
        _count: {
          reviews: this.reviews.filter((r) => r.locationId === row.id).length,
          mediaItems: this.businessMediaItems.filter(
            (m) => m.locationId === row.id,
          ).length,
          posts: this.businessPosts.filter((p) => p.locationId === row.id)
            .length,
        },
      };
    },
    findUnique: async (args: { where: { id?: string } }) => {
      const row = this.locations.find((l) => args.where.id && l.id === args.where.id);
      return row ? { ...row } : null;
    },
    count: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      return this.locations.filter((l) => {
        if (w.id) {
          if (typeof w.id === 'string' && l.id !== w.id) return false;
          if (typeof w.id === 'object' && Array.isArray(w.id.in) && !w.id.in.includes(l.id)) {
            return false;
          }
        }
        if (w.organizationId) {
          if (typeof w.organizationId === 'string' && l.organizationId !== w.organizationId) {
            return false;
          }
          if (
            typeof w.organizationId === 'object' &&
            Array.isArray(w.organizationId.in) &&
            !w.organizationId.in.includes(l.organizationId)
          ) {
            return false;
          }
        }
        if (w.organization?.status) {
          const org = this.organizations.find((o) => o.id === l.organizationId);
          if (!org || org.status !== w.organization.status) return false;
        }
        if (w.googleAccount?.googleConnection?.status) {
          const acc = this.googleAccounts.find((a) => a.id === l.googleAccountId);
          const conn = acc
            ? this.googleConnections.find((c) => c.id === acc.googleConnectionId)
            : null;
          if (!conn || conn.status !== w.googleAccount.googleConnection.status) {
            return false;
          }
        }
        if (w.googleAccountId && l.googleAccountId !== w.googleAccountId) return false;
        if (w.isActive !== undefined && l.isActive !== w.isActive) return false;
        if (w.OR && Array.isArray(w.OR)) {
          const needle = Object.values(w.OR[0] ?? {})[0]?.contains?.toLowerCase?.();
          if (needle) {
            const org = this.organizations.find((o) => o.id === l.organizationId);
            const matches =
              String(l.name ?? '').toLowerCase().includes(needle) ||
              String(l.address ?? '').toLowerCase().includes(needle) ||
              String(l.primaryCategory ?? '').toLowerCase().includes(needle) ||
              String(org?.name ?? '').toLowerCase().includes(needle);
            if (!matches) return false;
          }
        }
        return true;
      }).length;
    },
  };

  review = {
    findFirst: async () => null,
    findUnique: async (args: {
      where: {
        id?: string;
        organizationId_googleSubjectId?: {
          organizationId: string;
          googleSubjectId: string;
        };
      };
      select?: Record<string, unknown>;
    }) => {
      const row = this.googleConnections.find((c) => {
        if (args.where.id) return c.id === args.where.id;
        if (args.where.organizationId_googleSubjectId) {
          return (
            c.organizationId === args.where.organizationId_googleSubjectId.organizationId &&
            c.googleSubjectId === args.where.organizationId_googleSubjectId.googleSubjectId
          );
        }
        return false;
      });
      return row ? projectSelect(row, args.select) : null;
    },
    upsert: async (args: {
      where: {
        organizationId_googleSubjectId: {
          organizationId: string;
          googleSubjectId: string;
        };
      };
      create: Record<string, any>;
      update: Record<string, any>;
      select?: Record<string, unknown>;
    }) => {
      const existing = this.googleConnections.find(
        (c) =>
          c.organizationId === args.where.organizationId_googleSubjectId.organizationId &&
          c.googleSubjectId === args.where.organizationId_googleSubjectId.googleSubjectId,
      );
      if (existing) {
        Object.assign(existing, args.update, { updatedAt: new Date() });
        return projectSelect(existing, args.select);
      }
      const now = new Date();
      const row = {
        id: randomUUID(),
        createdAt: now,
        updatedAt: now,
        ...args.create,
      };
      this.googleConnections.push(row);
      return projectSelect(row, args.select);
    },
    findMany: async (args?: { where?: Record<string, any>; skip?: number; take?: number }) => {
      const w = args?.where ?? {};
      const rows = this.reviews.filter((r) => {
        const orgId = w.location?.organizationId ?? w.organizationId;
        if (orgId) {
          if (typeof orgId === 'string' && r.organizationId !== orgId) return false;
          if (
            typeof orgId === 'object' &&
            Array.isArray(orgId.in) &&
            !orgId.in.includes(r.organizationId)
          ) {
            return false;
          }
        }
        if (w.locationId && typeof w.locationId === 'string' && r.locationId !== w.locationId) {
          return false;
        }
        if (
          w.locationId &&
          typeof w.locationId === 'object' &&
          Array.isArray(w.locationId.in) &&
          !w.locationId.in.includes(r.locationId)
        ) {
          return false;
        }
        if (w.starRating && r.starRating !== w.starRating) return false;
        if (w.status && r.status !== w.status) return false;
        if (w.publishedReply === null && r.publishedReply !== null) return false;
        return true;
      });
      const skip = args?.skip ?? 0;
      const take = args?.take ?? rows.length;
      return rows.slice(skip, skip + take).map((r) => ({
        ...r,
        location: this.locations.find((l) => l.id === r.locationId) ?? null,
        audits: [],
      }));
    },
    count: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      return this.reviews.filter((r) => {
        const orgId = w.location?.organizationId ?? w.organizationId;
        if (orgId && r.organizationId !== orgId) return false;
        if (w.locationId && typeof w.locationId === 'string' && r.locationId !== w.locationId) {
          return false;
        }
        if (
          w.locationId &&
          typeof w.locationId === 'object' &&
          Array.isArray(w.locationId.in) &&
          !w.locationId.in.includes(r.locationId)
        ) {
          return false;
        }
        if (w.starRating && r.starRating !== w.starRating) return false;
        if (w.status && r.status !== w.status) return false;
        if (w.publishedReply === null && r.publishedReply !== null) return false;
        return true;
      }).length;
    },
    aggregate: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      const rows = this.reviews.filter((r) => {
        const orgId = w.location?.organizationId ?? w.organizationId;
        return !orgId || r.organizationId === orgId;
      });
      if (rows.length === 0) return { _avg: { starRating: null } };
      const sum = rows.reduce((acc, r) => acc + Number(r.starRating ?? 0), 0);
      return { _avg: { starRating: sum / rows.length } };
    },
    groupBy: async () => [],
  };

  businessPost = {
    findMany: async (args?: { where?: Record<string, any>; skip?: number; take?: number }) => {
      const w = args?.where ?? {};
      const rows = this.businessPosts.filter(
        (p) =>
          (!w.organizationId || p.organizationId === w.organizationId) &&
          (!w.locationId || p.locationId === w.locationId) &&
          (!w.state || p.state === w.state),
      );
      const skip = args?.skip ?? 0;
      const take = args?.take ?? rows.length;
      return rows.slice(skip, skip + take).map((p) => ({
        ...p,
        location: this.locations.find((l) => l.id === p.locationId) ?? null,
      }));
    },
    count: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      return this.businessPosts.filter(
        (p) =>
          (!w.organizationId || p.organizationId === w.organizationId) &&
          (!w.locationId || p.locationId === w.locationId) &&
          (!w.state || p.state === w.state),
      ).length;
    },
  };

  businessMedia = {
    findMany: async (args?: { where?: Record<string, any>; skip?: number; take?: number }) => {
      const w = args?.where ?? {};
      const rows = this.businessMediaItems.filter(
        (m) =>
          (!w.organizationId || m.organizationId === w.organizationId) &&
          (!w.locationId || m.locationId === w.locationId) &&
          (!w.mediaFormat || m.mediaFormat === w.mediaFormat),
      );
      const skip = args?.skip ?? 0;
      const take = args?.take ?? rows.length;
      return rows.slice(skip, skip + take).map((m) => ({
        ...m,
        location: this.locations.find((l) => l.id === m.locationId) ?? null,
      }));
    },
    count: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      return this.businessMediaItems.filter(
        (m) =>
          (!w.organizationId || m.organizationId === w.organizationId) &&
          (!w.locationId || m.locationId === w.locationId) &&
          (!w.mediaFormat || m.mediaFormat === w.mediaFormat),
      ).length;
    },
  };

  agencyClient = {
    findMany: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      return this.agencyClients.filter(
        (c) => !w.organizationId || c.organizationId === w.organizationId,
      );
    },
  };

  clientMembership = {
    findMany: async () => [],
    findFirst: async () => null,
    findUnique: async (args: {
      where: {
        id?: string;
        organizationId_googleSubjectId?: {
          organizationId: string;
          googleSubjectId: string;
        };
      };
      select?: Record<string, unknown>;
    }) => {
      const row = this.googleConnections.find((c) => {
        if (args.where.id) return c.id === args.where.id;
        if (args.where.organizationId_googleSubjectId) {
          return (
            c.organizationId === args.where.organizationId_googleSubjectId.organizationId &&
            c.googleSubjectId === args.where.organizationId_googleSubjectId.googleSubjectId
          );
        }
        return false;
      });
      return row ? projectSelect(row, args.select) : null;
    },
    upsert: async (args: {
      where: {
        organizationId_googleSubjectId: {
          organizationId: string;
          googleSubjectId: string;
        };
      };
      create: Record<string, any>;
      update: Record<string, any>;
      select?: Record<string, unknown>;
    }) => {
      const existing = this.googleConnections.find(
        (c) =>
          c.organizationId === args.where.organizationId_googleSubjectId.organizationId &&
          c.googleSubjectId === args.where.organizationId_googleSubjectId.googleSubjectId,
      );
      if (existing) {
        Object.assign(existing, args.update, { updatedAt: new Date() });
        return projectSelect(existing, args.select);
      }
      const now = new Date();
      const row = {
        id: randomUUID(),
        createdAt: now,
        updatedAt: now,
        ...args.create,
      };
      this.googleConnections.push(row);
      return projectSelect(row, args.select);
    },
  };

  locationAssignment = {
    findMany: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      return this.locationAssignments
        .filter((a) => {
          if (w.organizationId && a.organizationId !== w.organizationId) return false;
          if (w.userId && a.userId !== w.userId) return false;
          if (w.membershipId) {
            if (typeof w.membershipId === 'string' && a.membershipId !== w.membershipId) {
              return false;
            }
            if (
              typeof w.membershipId === 'object' &&
              Array.isArray(w.membershipId.in) &&
              !w.membershipId.in.includes(a.membershipId)
            ) {
              return false;
            }
          }
          if (w.locationId && a.locationId !== w.locationId) return false;
          if (w.isActive !== undefined && a.isActive !== w.isActive) return false;
          return true;
        })
        .map((a) => ({
          ...a,
          location: this.locations.find((l) => l.id === a.locationId) ?? null,
        }));
    },
    count: async (args?: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      return this.locationAssignments.filter(
        (a) =>
          (!w.organizationId || a.organizationId === w.organizationId) &&
          (w.isActive === undefined || a.isActive === w.isActive),
      ).length;
    },
    createMany: async (args: { data: Array<Record<string, any>>; skipDuplicates?: boolean }) => {
      let count = 0;
      const now = new Date();
      for (const item of args.data) {
        this.locationAssignments.push({
          ...item,
          id: item.id ?? randomUUID(),
          canView: item.canView ?? true,
          canSync: item.canSync ?? false,
          canDraftReply: item.canDraftReply ?? false,
          canPublishReply: item.canPublishReply ?? false,
          canManageSettings: item.canManageSettings ?? false,
          isActive: item.isActive ?? true,
          createdAt: now,
          updatedAt: now,
        });
        count++;
      }
      return { count };
    },
    deleteMany: async (args: { where?: Record<string, any> }) => {
      const w = args?.where ?? {};
      const before = this.locationAssignments.length;
      this.locationAssignments = this.locationAssignments.filter((a) => {
        const matchOrg = !w.organizationId || a.organizationId === w.organizationId;
        const matchMem =
          !w.membershipId ||
          (typeof w.membershipId === 'string'
            ? a.membershipId === w.membershipId
            : w.membershipId.in?.includes(a.membershipId));
        return !(matchOrg && matchMem);
      });
      return { count: before - this.locationAssignments.length };
    },
    updateMany: async (args: { where?: Record<string, any>; data: Record<string, any> }) => {
      const w = args?.where ?? {};
      let count = 0;
      for (const a of this.locationAssignments) {
        const matchOrg = !w.organizationId || a.organizationId === w.organizationId;
        const matchMem =
          !w.membershipId ||
          (typeof w.membershipId === 'string'
            ? a.membershipId === w.membershipId
            : w.membershipId.in?.includes(a.membershipId));
        if (matchOrg && matchMem) {
          Object.assign(a, args.data, { updatedAt: new Date() });
          count++;
        }
      }
      return { count };
    },
  };

  locationPerformance = {
    groupBy: async () => [],
    findMany: async (args?: { where?: Record<string, any>; take?: number }) => {
      const w = args?.where ?? {};
      return this.locationPerformances
        .filter((p) => {
          if (w.organizationId) {
            if (typeof w.organizationId === 'string' && p.organizationId !== w.organizationId) {
              return false;
            }
            if (
              typeof w.organizationId === 'object' &&
              Array.isArray(w.organizationId.in) &&
              !w.organizationId.in.includes(p.organizationId)
            ) {
              return false;
            }
          }
          if (w.locationId) {
            if (typeof w.locationId === 'string' && p.locationId !== w.locationId) {
              return false;
            }
            if (
              typeof w.locationId === 'object' &&
              Array.isArray(w.locationId.in) &&
              !w.locationId.in.includes(p.locationId)
            ) {
              return false;
            }
          }
          if (w.metricDate?.gte && p.metricDate < w.metricDate.gte) return false;
          if (w.metricDate?.lte && p.metricDate > w.metricDate.lte) return false;
          return true;
        })
        .slice(0, args?.take ?? this.locationPerformances.length);
    },
  };

  syncJob = {
    findMany: async (args?: { where?: Record<string, any>; take?: number }) => {
      const w = args?.where ?? {};
      return this.syncJobs
        .filter((s) => {
          if (w.organizationId) {
            if (typeof w.organizationId === 'string' && s.organizationId !== w.organizationId) {
              return false;
            }
            if (
              typeof w.organizationId === 'object' &&
              Array.isArray(w.organizationId.in) &&
              !w.organizationId.in.includes(s.organizationId)
            ) {
              return false;
            }
          }
          if (w.status && s.status !== w.status) return false;
          return true;
        })
        .sort(
          (a, b) =>
            new Date(b.completedAt ?? b.createdAt ?? 0).getTime() -
            new Date(a.completedAt ?? a.createdAt ?? 0).getTime(),
        )
        .slice(0, args?.take ?? this.syncJobs.length);
    },
  };

  auditLog = {
    create: async (args: { data: Partial<AuditLogRow> & { actorType: AuditActorType; action: string; resourceType: string } }) => {
      const row: AuditLogRow = {
        id: randomUUID(),
        actorType: args.data.actorType,
        userId: args.data.userId ?? null,
        platformAdminId: args.data.platformAdminId ?? null,
        organizationId: args.data.organizationId ?? null,
        action: args.data.action,
        resourceType: args.data.resourceType,
        resourceId: args.data.resourceId ?? null,
        ipAddress: args.data.ipAddress ?? null,
        userAgent: args.data.userAgent ?? null,
        metadata: args.data.metadata ?? null,
        createdAt: new Date(),
      };
      this.auditLogs.push(row);
      return { ...row };
    },
    findMany: async (args: {
      where?: {
        organizationId?: string | { in: string[] };
        action?: string;
        resourceType?: string;
        createdAt?: { gte?: Date; lte?: Date };
        OR?: Array<{ userId?: string; platformAdminId?: string; resourceId?: string }>;
      };
      skip?: number;
      take?: number;
    }) => {
      const w = args?.where ?? {};
      const rows = this.auditLogs
        .filter((l) => {
          if (w.organizationId) {
            if (typeof w.organizationId === 'string' && l.organizationId !== w.organizationId) {
              return false;
            }
            if (
              typeof w.organizationId === 'object' &&
              Array.isArray(w.organizationId.in) &&
              (!l.organizationId || !w.organizationId.in.includes(l.organizationId))
            ) {
              return false;
            }
          }
          if (w.action && l.action !== w.action) return false;
          if (w.resourceType && l.resourceType !== w.resourceType) {
            return false;
          }
          if (w.createdAt?.gte && l.createdAt < w.createdAt.gte) return false;
          if (w.createdAt?.lte && l.createdAt > w.createdAt.lte) return false;
          if (w.OR && w.OR.length > 0) {
            const matched = w.OR.some(
              (clause) =>
                (clause.userId !== undefined && l.userId === clause.userId) ||
                (clause.platformAdminId !== undefined &&
                  l.platformAdminId === clause.platformAdminId) ||
                (clause.resourceId !== undefined && l.resourceId === clause.resourceId),
            );
            if (!matched) return false;
          }
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const skip = args?.skip ?? 0;
      const take = args?.take ?? rows.length;
      return rows.slice(skip, skip + take);
    },
    count: async (args: {
      where: {
        organizationId?: string | { in: string[] };
        action?: string;
        resourceType?: string;
        createdAt?: { gte?: Date; lte?: Date };
      };
    }) => {
      return this.auditLogs.filter((l) => {
        if (args.where.organizationId) {
          if (
            typeof args.where.organizationId === 'string' &&
            l.organizationId !== args.where.organizationId
          ) {
            return false;
          }
          if (
            typeof args.where.organizationId === 'object' &&
            Array.isArray(args.where.organizationId.in) &&
            (!l.organizationId || !args.where.organizationId.in.includes(l.organizationId))
          ) {
            return false;
          }
        }
        if (args.where.action && l.action !== args.where.action) return false;
        if (args.where.resourceType && l.resourceType !== args.where.resourceType) {
          return false;
        }
        if (args.where.createdAt?.gte && l.createdAt < args.where.createdAt.gte) return false;
        if (args.where.createdAt?.lte && l.createdAt > args.where.createdAt.lte) return false;
        return true;
      }).length;
    },
  };

  paymentTransaction = {
    findUnique: async (args: { where: { id?: string; receipt?: string; razorpayOrderId?: string; razorpayPaymentId?: string } }) => {
      const row = this.paymentTransactions.find(
        (t) =>
          (args.where.id && t.id === args.where.id) ||
          (args.where.receipt && t.receipt === args.where.receipt) ||
          (args.where.razorpayOrderId && t.razorpayOrderId === args.where.razorpayOrderId) ||
          (args.where.razorpayPaymentId && t.razorpayPaymentId === args.where.razorpayPaymentId),
      );
      return row ? { ...row } : null;
    },
    findUniqueOrThrow: async (args: { where: { id: string } }) => {
      const row = this.paymentTransactions.find((t) => t.id === args.where.id);
      if (!row) throw new Error('PaymentTransaction not found');
      return { ...row };
    },
    findFirst: async (args: { where?: Record<string, any> }) => {
      const matches = this.paymentTransactions
        .filter((t) => {
          const w = args.where ?? {};
          if (w.organizationId && t.organizationId !== w.organizationId) return false;
          if (w.planId && t.planId !== w.planId) return false;
          if (w.purpose && t.purpose !== w.purpose) return false;
          if (w.amountPaise !== undefined && t.amountPaise !== w.amountPaise) return false;
          if (w.currency && t.currency !== w.currency) return false;
          if (w.status && t.status !== w.status) return false;
          if (w.expiresAt?.gt && (!t.expiresAt || t.expiresAt <= w.expiresAt.gt)) return false;
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return matches[0] ? { ...matches[0] } : null;
    },
    findMany: async (args?: { where?: Record<string, any>; take?: number }) => {
      const w = args?.where ?? {};
      return this.paymentTransactions
        .filter((t) => !w.organizationId || t.organizationId === w.organizationId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, args?.take ?? 25)
        .map((t) => ({
          ...t,
          plan: this.plans.find((p) => p.id === t.planId) ?? null,
        }));
    },
    create: async (args: { data: Record<string, any> }) => {
      const d = args.data;
      if (
        this.paymentTransactions.some(
          (t) =>
            t.receipt === d.receipt ||
            t.razorpayOrderId === d.razorpayOrderId ||
            (d.razorpayPaymentId && t.razorpayPaymentId === d.razorpayPaymentId),
        )
      ) {
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      }
      const now = new Date();
      const row = {
        id: d.id ?? randomUUID(),
        organizationId: d.organizationId,
        subscriptionId: d.subscriptionId ?? null,
        planId: d.planId,
        initiatedByUserId: d.initiatedByUserId ?? null,
        provider: d.provider ?? PaymentProvider.RAZORPAY,
        purpose: d.purpose ?? PaymentPurpose.INITIAL_PURCHASE,
        status: d.status ?? PaymentTransactionStatus.CREATED,
        receipt: d.receipt,
        razorpayOrderId: d.razorpayOrderId,
        razorpayPaymentId: d.razorpayPaymentId ?? null,
        amountPaise: d.amountPaise,
        currency: d.currency ?? 'INR',
        periodDays: d.periodDays ?? 30,
        failureCode: d.failureCode ?? null,
        failureReason: d.failureReason ?? null,
        capturedAt: d.capturedAt ?? null,
        expiresAt: d.expiresAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.paymentTransactions.push(row);
      return { ...row };
    },
    update: async (args: { where: { id: string }; data: Record<string, any> }) => {
      const row = this.paymentTransactions.find((t) => t.id === args.where.id);
      if (!row) throw new Error('PaymentTransaction not found');
      Object.assign(row, args.data, { updatedAt: new Date() });
      return { ...row };
    },
    updateMany: async (args: { where: Record<string, any>; data: Record<string, any> }) => {
      let count = 0;
      for (const row of this.paymentTransactions) {
        const w = args.where;
        const matches =
          (!w.id || row.id === w.id) &&
          (!w.status?.in || w.status.in.includes(row.status)) &&
          (!w.status || typeof w.status !== 'string' || row.status === w.status);
        if (matches) {
          Object.assign(row, args.data, { updatedAt: new Date() });
          count += 1;
        }
      }
      return { count };
    },
    deleteMany: async (args: { where: Record<string, any> }) => {
      const before = this.paymentTransactions.length;
      const w = args.where;
      this.paymentTransactions = this.paymentTransactions.filter((row) => {
        const matchesId = !w.id || row.id === w.id;
        const matchesOrder =
          !w.razorpayOrderId || row.razorpayOrderId === w.razorpayOrderId;
        return !(matchesId && matchesOrder);
      });
      return { count: before - this.paymentTransactions.length };
    },
  };

  paymentAttempt = {
    upsert: async (args: {
      where: { razorpayPaymentId: string };
      create: Record<string, any>;
      update: Record<string, any>;
    }) => {
      const existing = this.paymentAttempts.find(
        (a) => a.razorpayPaymentId === args.where.razorpayPaymentId,
      );
      if (existing) {
        for (const [k, v] of Object.entries(args.update)) {
          if (v !== undefined) existing[k] = v;
        }
        existing.updatedAt = new Date();
        return { ...existing };
      }
      const now = new Date();
      const d = args.create;
      const row = {
        id: d.id ?? randomUUID(),
        paymentTransactionId: d.paymentTransactionId,
        organizationId: d.organizationId,
        provider: d.provider ?? PaymentProvider.RAZORPAY,
        razorpayPaymentId: d.razorpayPaymentId,
        status: d.status ?? PaymentAttemptStatus.CREATED,
        method: d.method ?? null,
        amountPaise: d.amountPaise,
        currency: d.currency ?? 'INR',
        failureCode: d.failureCode ?? null,
        failureReason: d.failureReason ?? null,
        failureSource: d.failureSource ?? null,
        failureStep: d.failureStep ?? null,
        authorizedAt: d.authorizedAt ?? null,
        capturedAt: d.capturedAt ?? null,
        failedAt: d.failedAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.paymentAttempts.push(row);
      return { ...row };
    },
  };

  paymentWebhookEvent = {
    create: async (args: { data: Record<string, any> }) => {
      const d = args.data;
      const provider = d.provider ?? PaymentProvider.RAZORPAY;
      if (
        this.paymentWebhookEvents.some(
          (e) => e.provider === provider && e.externalEventId === d.externalEventId,
        )
      ) {
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      }
      const now = new Date();
      const row = {
        id: d.id ?? randomUUID(),
        provider,
        externalEventId: d.externalEventId,
        eventType: d.eventType,
        razorpayOrderId: d.razorpayOrderId ?? null,
        razorpayPaymentId: d.razorpayPaymentId ?? null,
        signatureVerified: Boolean(d.signatureVerified),
        payloadHash: d.payloadHash,
        sanitizedPayload: d.sanitizedPayload ?? null,
        status: d.status ?? WebhookProcessingStatus.RECEIVED,
        processingAttempts: d.processingAttempts ?? 0,
        lastError: d.lastError ?? null,
        receivedAt: now,
        processedAt: d.processedAt ?? null,
        updatedAt: now,
      };
      this.paymentWebhookEvents.push(row);
      return { ...row };
    },
  };

  userPermissionGrant = {
    findMany: async (args?: {
      where?: { userId?: string; organizationId?: string | { in: string[] } };
      select?: Record<string, unknown>;
    }) => {
      const rows = this.userPermissionGrants.filter((g) => {
        if (args?.where?.userId && g.userId !== args.where.userId) return false;
        const orgFilter = args?.where?.organizationId;
        if (typeof orgFilter === 'string' && g.organizationId !== orgFilter) return false;
        if (
          typeof orgFilter === 'object' &&
          orgFilter?.in &&
          !orgFilter.in.includes(g.organizationId)
        ) {
          return false;
        }
        return true;
      });
      return rows.map((r) => projectSelect(r, args?.select));
    },
    createMany: async (args: { data: Array<Record<string, any>>; skipDuplicates?: boolean }) => {
      let count = 0;
      const now = new Date();
      for (const item of args.data) {
        const dup = this.userPermissionGrants.find(
          (g) =>
            g.userId === item.userId &&
            g.organizationId === item.organizationId &&
            g.permissionKey === item.permissionKey,
        );
        if (dup) {
          if (args.skipDuplicates) continue;
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        this.userPermissionGrants.push({
          ...item,
          id: item.id ?? randomUUID(),
          granted: item.granted ?? true,
          createdAt: now,
          updatedAt: now,
        });
        count++;
      }
      return { count };
    },
    deleteMany: async (args: {
      where: {
        userId?: string;
        organizationId?: string | { notIn: string[] };
      };
    }) => {
      const before = this.userPermissionGrants.length;
      this.userPermissionGrants = this.userPermissionGrants.filter((g) => {
        const matchesUser = !args.where.userId || g.userId === args.where.userId;
        const matchesOrg =
          !args.where.organizationId ||
          (typeof args.where.organizationId === 'string'
            ? g.organizationId === args.where.organizationId
            : !args.where.organizationId.notIn.includes(g.organizationId));
        return !(matchesUser && matchesOrg);
      });
      return { count: before - this.userPermissionGrants.length };
    },
  };

  platformPermissionGrant = {
    findMany: async (args?: {
      where?: { platformAdminId?: string };
      select?: Record<string, unknown>;
    }) => {
      const rows = this.platformPermissionGrants.filter(
        (g) => !args?.where?.platformAdminId || g.platformAdminId === args.where.platformAdminId,
      );
      return rows.map((r) => projectSelect(r, args?.select));
    },
    createMany: async (args: { data: Array<Record<string, any>>; skipDuplicates?: boolean }) => {
      let count = 0;
      const now = new Date();
      for (const item of args.data) {
        const dup = this.platformPermissionGrants.find(
          (g) =>
            g.platformAdminId === item.platformAdminId &&
            g.permissionKey === item.permissionKey,
        );
        if (dup) {
          if (args.skipDuplicates) continue;
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        this.platformPermissionGrants.push({
          ...item,
          id: item.id ?? randomUUID(),
          granted: item.granted ?? true,
          createdAt: now,
          updatedAt: now,
        });
        count++;
      }
      return { count };
    },
    deleteMany: async (args: { where: { platformAdminId?: string } }) => {
      const before = this.platformPermissionGrants.length;
      this.platformPermissionGrants = this.platformPermissionGrants.filter(
        (g) => args.where.platformAdminId && g.platformAdminId !== args.where.platformAdminId,
      );
      return { count: before - this.platformPermissionGrants.length };
    },
  };

  platformManagerBusinessAssignment = {
    findMany: async (args?: {
      where?: { platformAdminId?: string; organizationId?: string };
      select?: Record<string, unknown>;
      include?: Record<string, any>;
    }) => {
      const rows = this.platformManagerBusinessAssignments.filter(
        (a) =>
          (!args?.where?.platformAdminId || a.platformAdminId === args.where.platformAdminId) &&
          (!args?.where?.organizationId || a.organizationId === args.where.organizationId),
      );
      return rows.map((r) => {
        if (args?.select) return projectSelect(r, args.select);
        const org = this.organizations.find((o) => o.id === r.organizationId);
        return {
          ...r,
          ...(args?.include?.organization ? { organization: org ? { ...org } : null } : {}),
        };
      });
    },
    createMany: async (args: { data: Array<Record<string, any>>; skipDuplicates?: boolean }) => {
      let count = 0;
      const now = new Date();
      for (const item of args.data) {
        const dup = this.platformManagerBusinessAssignments.find(
          (a) =>
            a.platformAdminId === item.platformAdminId &&
            a.organizationId === item.organizationId,
        );
        if (dup) {
          if (args.skipDuplicates) continue;
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        this.platformManagerBusinessAssignments.push({
          id: item.id ?? randomUUID(),
          platformAdminId: item.platformAdminId,
          organizationId: item.organizationId,
          assignedByPlatformAdminId: item.assignedByPlatformAdminId ?? null,
          createdAt: now,
        });
        count++;
      }
      return { count };
    },
    deleteMany: async (args: {
      where: { platformAdminId?: string; organizationId?: string };
    }) => {
      const before = this.platformManagerBusinessAssignments.length;
      this.platformManagerBusinessAssignments =
        this.platformManagerBusinessAssignments.filter(
          (a) =>
            !(
              (!args.where.platformAdminId ||
                a.platformAdminId === args.where.platformAdminId) &&
              (!args.where.organizationId ||
                a.organizationId === args.where.organizationId)
            ),
        );
      return { count: before - this.platformManagerBusinessAssignments.length };
    },
  };

  permissionChangeLog = {
    create: async (args: { data: Record<string, any> }) => {
      const row = {
        ...args.data,
        id: args.data.id ?? randomUUID(),
        createdAt: new Date(),
      };
      this.permissionChangeLogs.push(row);
      return { ...row };
    },
    findMany: async (args?: {
      where?: { targetUserId?: string; targetPlatformAdminId?: string };
      take?: number;
      include?: Record<string, any>;
    }) => {
      const rows = this.permissionChangeLogs
        .filter(
          (l) =>
            (!args?.where?.targetUserId || l.targetUserId === args.where.targetUserId) &&
            (!args?.where?.targetPlatformAdminId ||
              l.targetPlatformAdminId === args.where.targetPlatformAdminId),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, args?.take ?? this.permissionChangeLogs.length);
      return rows.map((l) => {
        const actorAdmin = l.actorPlatformAdminId
          ? this.platformAdmins.find((a) => a.id === l.actorPlatformAdminId)
          : null;
        return {
          ...l,
          actorPlatformAdmin: actorAdmin
            ? { id: actorAdmin.id, email: actorAdmin.email, name: actorAdmin.name }
            : null,
        };
      });
    },
  };
}
