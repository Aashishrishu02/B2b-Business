import { randomUUID } from 'node:crypto';
import {
  AuditActorType,
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  OutboxStatus,
  PlanInterval,
  PlatformAdminStatus,
  PlatformRole,
  SubscriptionStatus,
  UsageMetricType,
  UserStatus,
} from '../../src/generated/prisma/enums.js';

interface UserRow {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  isEmailVerified: boolean;
  emailVerifiedAt: Date | null;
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
  createdAt: Date;
  updatedAt: Date;
}

interface OrganizationMembershipRow {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  status: MembershipStatus;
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
  outboxEvents: Array<Record<string, any>> = [];
  auditLogs: AuditLogRow[] = [];
  postgresHealthy = true;

  async $connect(): Promise<void> {}
  async $disconnect(): Promise<void> {}

  async $queryRaw(): Promise<unknown> {
    if (!this.postgresHealthy) {
      throw new Error('Postgres unavailable');
    }
    return [{ '?column?': 1 }];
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
      select?: Record<string, unknown>;
    }) => {
      const row = this.users.find(
        (u) =>
          (args.where.id && u.id === args.where.id) ||
          (args.where.email && u.email === args.where.email),
      );
      return row ? projectSelect(row as unknown as Record<string, unknown>, args.select) : null;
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
      data: Partial<UserRow>;
      select?: Record<string, unknown>;
    }) => {
      const row = this.users.find((u) => u.id === args.where.id);
      if (!row) throw new Error('User not found');
      Object.assign(row, args.data, { updatedAt: new Date() });
      return projectSelect(row as unknown as Record<string, unknown>, args.select);
    },
  };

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
            googleAccounts: 0,
            locations: 0,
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
    findMany: async (args?: { where?: { status?: OrganizationStatus }; skip?: number; take?: number }) => {
      let rows = [...this.organizations];
      if (args?.where?.status) {
        rows = rows.filter((o) => o.status === args.where!.status);
      }
      const skip = args?.skip ?? 0;
      const take = args?.take ?? rows.length;
      return rows.slice(skip, skip + take).map((row) => ({
        ...row,
        _count: {
          memberships: this.memberships.filter((m) => m.organizationId === row.id).length,
          googleAccounts: 0,
          locations: 0,
          subscriptions: this.subscriptions.filter((s) => s.organizationId === row.id).length,
        },
      }));
    },
    count: async (args?: { where?: { status?: OrganizationStatus } }) => {
      let rows = this.organizations;
      if (args?.where?.status) {
        rows = rows.filter((o) => o.status === args.where!.status);
      }
      return rows.length;
    },
    create: async (args: {
      data: {
        name: string;
        slug: string;
        type?: OrganizationType;
        status?: OrganizationStatus;
      };
    }) => {
      const now = new Date();
      const row: OrganizationRow = {
        id: randomUUID(),
        name: args.data.name,
        slug: args.data.slug,
        type: args.data.type ?? OrganizationType.BUSINESS,
        status: args.data.status ?? OrganizationStatus.ACTIVE,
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
  };

  platformAdmin = {
    findUnique: async (args: {
      where: { id?: string; email?: string };
      select?: Record<string, unknown>;
    }) => {
      const row = this.platformAdmins.find(
        (a) =>
          (args.where.id && a.id === args.where.id) ||
          (args.where.email && a.email === args.where.email),
      );
      return row
        ? projectSelect(row as unknown as Record<string, unknown>, args.select)
        : null;
    },
    update: async (args: {
      where: { id: string };
      data: Partial<PlatformAdminRow>;
      select?: Record<string, unknown>;
    }) => {
      const row = this.platformAdmins.find((a) => a.id === args.where.id);
      if (!row) throw new Error('PlatformAdmin not found');
      Object.assign(row, args.data, { updatedAt: new Date() });
      return projectSelect(row as unknown as Record<string, unknown>, args.select);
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
    findMany: async () => [],
    findFirst: async () => null,
    count: async () => 0,
  };

  googleAccount = {
    findMany: async () => [],
    count: async () => 0,
  };

  location = {
    findMany: async () => [],
    findFirst: async () => null,
  };

  review = {
    findFirst: async () => null,
    findMany: async () => [],
    count: async () => 0,
    aggregate: async () => ({ _avg: { starRating: null } }),
    groupBy: async () => [],
  };

  locationPerformance = {
    groupBy: async () => [],
  };

  syncJob = {
    findMany: async () => [],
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
      where: { organizationId?: string; action?: string; resourceType?: string };
      skip?: number;
      take?: number;
    }) => {
      const rows = this.auditLogs
        .filter((l) => {
          if (args.where.organizationId && l.organizationId !== args.where.organizationId) {
            return false;
          }
          if (args.where.action && l.action !== args.where.action) return false;
          if (args.where.resourceType && l.resourceType !== args.where.resourceType) {
            return false;
          }
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const skip = args.skip ?? 0;
      const take = args.take ?? rows.length;
      return rows.slice(skip, skip + take);
    },
    count: async (args: {
      where: { organizationId?: string; action?: string; resourceType?: string };
    }) => {
      return this.auditLogs.filter((l) => {
        if (args.where.organizationId && l.organizationId !== args.where.organizationId) {
          return false;
        }
        if (args.where.action && l.action !== args.where.action) return false;
        if (args.where.resourceType && l.resourceType !== args.where.resourceType) {
          return false;
        }
        return true;
      }).length;
    },
  };
}
