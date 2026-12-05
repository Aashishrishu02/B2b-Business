import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { InMemoryPrismaService } from '../../test/helpers/in-memory-prisma.js';
import { AuditService } from '../audit/audit.service.js';
import { DatabaseService } from '../database/database.service.js';
import {
  AgencyClientStatus,
  ClientAccessRole,
  GoogleConnectionStatus,
  MembershipStatus,
  OffboardingStatus,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
} from '../generated/prisma/enums.js';
import {
  addBusinessDays,
  computeRetentionExpiry,
  GBP_CONTENT_RETENTION_DAYS,
  GbpRetentionService,
} from '../google/gbp-retention.service.js';
import type { GoogleOAuthService } from '../google/google-oauth.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AgencyClientsService } from './agency-clients.service.js';
import { LocationAssignmentsService } from './location-assignments.service.js';
import { TenantAccessPolicyService } from './tenant-access-policy.service.js';

describe('Agency Multi-Tenant Access, Assignments & 30-Day Retention', () => {
  it('enforces organization/client/location scoping for STAFF, MANAGER, CLIENT_OWNER vs OWNER', async () => {
    const locations = [
      { id: 'loc-1', organizationId: 'org-agency', agencyClientId: 'client-1' },
      { id: 'loc-2', organizationId: 'org-agency', agencyClientId: 'client-2' },
    ];
    const assignments = [
      {
        id: 'assign-1',
        organizationId: 'org-agency',
        locationId: 'loc-1',
        membershipId: 'mem-staff',
        agencyClientId: null,
        canView: true,
        canSync: false,
        canDraftReply: true,
        canPublishReply: false,
        canManageSettings: false,
        isActive: true,
      },
    ];
    const clientMemberships = [
      {
        id: 'cm-1',
        organizationId: 'org-agency',
        agencyClientId: 'client-2',
        userId: 'user-client-owner',
        clientRole: ClientAccessRole.CLIENT_OWNER,
        status: MembershipStatus.ACTIVE,
        canViewAnalytics: true,
        canViewReviews: true,
        canDraftReplies: true,
        canPublishReplies: true,
        canManageConnections: true,
        canTriggerSync: true,
        agencyClient: { status: AgencyClientStatus.ACTIVE },
      },
    ];

    const mockPrisma = {
      locationAssignment: {
        findMany: async ({ where }: any) =>
          assignments.filter((a) => {
            if (a.organizationId !== where.organizationId || !a.isActive) {
              return false;
            }
            if (where.membershipId && a.membershipId !== where.membershipId) {
              return false;
            }
            if (where.agencyClientId?.in) {
              return Boolean(
                a.agencyClientId &&
                  where.agencyClientId.in.includes(a.agencyClientId),
              );
            }
            return true;
          }),
        count: async ({ where }: any) =>
          assignments.filter(
            (a) => a.organizationId === where.organizationId && a.isActive,
          ).length,
      },
      clientMembership: {
        findMany: async ({ where }: any) =>
          clientMemberships.filter(
            (m) =>
              m.organizationId === where.organizationId &&
              m.userId === where.userId &&
              m.status === where.status,
          ),
        findUnique: async ({ where }: any) =>
          clientMemberships.find(
            (m) =>
              m.agencyClientId === where.agencyClientId_userId.agencyClientId &&
              m.userId === where.agencyClientId_userId.userId,
          ) ?? null,
      },
      location: {
        findMany: async ({ where }: any) =>
          locations.filter(
            (l) =>
              l.organizationId === where.organizationId &&
              (!where.agencyClientId?.in ||
                where.agencyClientId.in.includes(l.agencyClientId)),
          ),
      },
    } as unknown as PrismaService;

    const policy = new TenantAccessPolicyService(mockPrisma);

    // OWNER sees everything unrestricted
    const ownerScope = await policy.resolveLocationAccessScope(
      {
        organizationId: 'org-agency',
        organizationType: OrganizationType.AGENCY,
        membershipId: 'mem-owner',
        role: OrganizationRole.OWNER,
      },
      'user-owner',
    );
    expect(ownerScope.unrestricted).toBe(true);

    // STAFF assigned only to loc-1 cannot access loc-2 and cannot publish replies
    const staffCtx = {
      organizationId: 'org-agency',
      organizationType: OrganizationType.AGENCY,
      membershipId: 'mem-staff',
      role: OrganizationRole.STAFF,
    };
    const staffScope = await policy.resolveLocationAccessScope(
      staffCtx,
      'user-staff',
    );
    expect(staffScope.unrestricted).toBe(false);
    expect(staffScope.allowedLocationIds).toEqual(['loc-1']);

    await expect(
      policy.assertLocationPermission(
        staffCtx,
        'user-staff',
        'loc-1',
        'canDraftReply',
      ),
    ).resolves.toMatchObject({ canDraftReply: true });

    await expect(
      policy.assertLocationPermission(
        staffCtx,
        'user-staff',
        'loc-1',
        'canPublishReply',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      policy.assertLocationPermission(
        staffCtx,
        'user-staff',
        'loc-2',
        'canView',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // CLIENT_OWNER only accesses client-2 (loc-2) and can manage client-2 OAuth connection
    const clientCtx = {
      organizationId: 'org-agency',
      organizationType: OrganizationType.AGENCY,
      membershipId: 'mem-viewer-client',
      role: OrganizationRole.VIEWER,
    };
    const clientScope = await policy.resolveLocationAccessScope(
      clientCtx,
      'user-client-owner',
    );
    expect(clientScope.allowedLocationIds).toEqual(['loc-2']);
    expect(
      await policy.canManageClientConnection(
        clientCtx,
        'user-client-owner',
        'client-2',
      ),
    ).toBe(true);
    expect(
      await policy.canManageClientConnection(
        clientCtx,
        'user-client-owner',
        'client-1',
      ),
    ).toBe(false);
  });

  it('supports client invitation single-use acceptance, cross-email rejection, and compliant disconnect + purge', async () => {
    const clients: Array<Record<string, any>> = [];
    const invitations: Array<Record<string, any>> = [];
    const clientMemberships: Array<Record<string, any>> = [];
    const orgMemberships: Array<Record<string, any>> = [
      {
        id: 'mem-owner',
        organizationId: 'org-1',
        userId: 'user-owner',
        role: OrganizationRole.OWNER,
        status: MembershipStatus.ACTIVE,
      },
    ];
    const users = [
      { id: 'user-owner', email: 'agency@example.com', name: 'Agency Owner' },
      { id: 'user-client', email: 'client@clinic.com', name: 'Clinic Owner' },
      { id: 'user-wrong', email: 'other@clinic.com', name: 'Wrong User' },
    ];
    const connections = [
      {
        id: 'gconn-1',
        organizationId: 'org-1',
        agencyClientId: null as string | null,
        status: GoogleConnectionStatus.ACTIVE,
        offboardingStatus: OffboardingStatus.NONE,
      },
    ];
    const assignments = [
      {
        id: 'assign-c1',
        organizationId: 'org-1',
        locationId: 'loc-c1',
        agencyClientId: null as string | null,
        isActive: true,
      },
    ];
    const auditLogs: Array<Record<string, any>> = [];

    const mockPrisma: any = {
      $transaction: async (arg: any) =>
        typeof arg === 'function' ? arg(mockPrisma) : Promise.all(arg),
      user: {
        findUnique: async ({ where }: any) =>
          users.find((u) => u.id === where.id) ?? null,
      },
      agencyClient: {
        findUnique: async ({ where }: any) =>
          clients.find(
            (c) =>
              c.organizationId === where.organizationId_slug.organizationId &&
              c.slug === where.organizationId_slug.slug,
          ) ?? null,
        findFirst: async ({ where }: any) =>
          clients.find(
            (c) =>
              c.id === where.id && c.organizationId === where.organizationId,
          ) ?? null,
        create: async ({ data }: any) => {
          const row = { id: `client-${clients.length + 1}`, ...data };
          clients.push(row);
          return row;
        },
        update: async ({ where, data }: any) => {
          const row = clients.find((c) => c.id === where.id);
          if (row) Object.assign(row, data);
          return row;
        },
      },
      agencyClientInvitation: {
        create: async ({ data }: any) => {
          const row = {
            id: `inv-${invitations.length + 1}`,
            createdAt: new Date(),
            ...data,
          };
          invitations.push(row);
          return row;
        },
        findUnique: async ({ where }: any) =>
          invitations.find((i) => i.tokenHash === where.tokenHash) ?? null,
        updateMany: async ({ where, data }: any) => {
          let count = 0;
          for (const inv of invitations) {
            if (
              (!where.id || inv.id === where.id) &&
              (!where.agencyClientId ||
                inv.agencyClientId === where.agencyClientId) &&
              (!where.status || inv.status === where.status)
            ) {
              Object.assign(inv, data);
              count++;
            }
          }
          return { count };
        },
      },
      organizationMembership: {
        findUnique: async ({ where }: any) =>
          orgMemberships.find(
            (m) =>
              m.organizationId === where.organizationId_userId.organizationId &&
              m.userId === where.organizationId_userId.userId,
          ) ?? null,
        create: async ({ data }: any) => {
          const row = { id: `orgmem-${orgMemberships.length + 1}`, ...data };
          orgMemberships.push(row);
          return row;
        },
      },
      clientMembership: {
        upsert: async ({ where, create, update }: any) => {
          const existing = clientMemberships.find(
            (m) =>
              m.agencyClientId === where.agencyClientId_userId.agencyClientId &&
              m.userId === where.agencyClientId_userId.userId,
          );
          if (existing) {
            Object.assign(existing, update);
            return existing;
          }
          const created = {
            id: `cm-${clientMemberships.length + 1}`,
            ...create,
          };
          clientMemberships.push(created);
          return created;
        },
        updateMany: async ({ where, data }: any) => {
          let count = 0;
          for (const m of clientMemberships) {
            if (m.agencyClientId === where.agencyClientId) {
              Object.assign(m, data);
              count++;
            }
          }
          return { count };
        },
      },
      googleConnection: {
        findMany: async ({ where }: any) =>
          connections.filter(
            (c) =>
              c.organizationId === where.organizationId &&
              c.agencyClientId === where.agencyClientId &&
              c.status !== where.status.not,
          ),
        update: async ({ where, data }: any) => {
          const row = connections.find((c) => c.id === where.id);
          if (row) Object.assign(row, data);
          return row;
        },
      },
      locationAssignment: {
        updateMany: async ({ where, data }: any) => {
          for (const a of assignments) {
            if (a.agencyClientId === where.agencyClientId) {
              Object.assign(a, data);
            }
          }
          return { count: 1 };
        },
      },
      googleAccount: { updateMany: async () => ({ count: 1 }) },
      auditLog: {
        create: async ({ data }: any) => {
          auditLogs.push(data);
          return data;
        },
      },
    };

    const auditService = {
      record: async (entry: any) => {
        auditLogs.push(entry);
      },
    } as unknown as AuditService;

    const accessPolicy = new TenantAccessPolicyService({
      clientMembership: {
        findUnique: async () => null,
        findMany: async () => [],
      },
      locationAssignment: {
        findMany: async () => [],
        count: async () => 0,
      },
      location: { findMany: async () => [] },
    } as unknown as PrismaService);

    let disconnectCalls = 0;
    const mockOAuth = {
      disconnectConnection: async (_orgId: string, connId: string) => {
        disconnectCalls++;
        const c = connections.find((row) => row.id === connId);
        if (c) c.status = GoogleConnectionStatus.DISCONNECTED;
        return { disconnected: true };
      },
    } as unknown as GoogleOAuthService;

    let purgeCalls = 0;
    const mockRetention = {
      purgeClientCachedContent: async () => {
        purgeCalls++;
        return { id: 'ret-audit-1', locationsScrubbed: 1 };
      },
    } as unknown as GbpRetentionService;

    const clientsService = new AgencyClientsService(
      mockPrisma as PrismaService,
      auditService,
      accessPolicy,
      mockOAuth,
      mockRetention,
    );

    const ownerCtx = {
      organizationId: 'org-1',
      organizationName: 'Growth Agency',
      organizationSlug: 'growth-agency',
      organizationStatus: OrganizationStatus.ACTIVE,
      organizationType: OrganizationType.AGENCY,
      membershipId: 'mem-owner',
      role: OrganizationRole.OWNER,
    };

    const client = await clientsService.createClient(ownerCtx, 'user-owner', {
      name: 'Sunrise Clinic',
      contactEmail: 'client@clinic.com',
    });
    connections[0].agencyClientId = client.id;
    assignments[0].agencyClientId = client.id;

    const { inviteToken } = await clientsService.createInvitation(
      ownerCtx,
      'user-owner',
      client.id,
      { email: 'client@clinic.com', clientRole: ClientAccessRole.CLIENT_OWNER },
    );

    // Wrong email cannot accept
    await expect(
      clientsService.acceptInvitation('user-wrong', inviteToken),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Intended user accepts once; token cannot be reused
    const membership = await clientsService.acceptInvitation(
      'user-client',
      inviteToken,
    );
    expect(membership.canManageConnections).toBe(true);
    expect(orgMemberships).toHaveLength(2);

    await expect(
      clientsService.acceptInvitation('user-client', inviteToken),
    ).rejects.toThrow(/accepted/);

    // Compliant disconnect revokes Google tokens, purges cached content, deactivates assignments
    const res = await clientsService.disconnectClient(
      ownerCtx,
      'user-owner',
      client.id,
      { reason: 'Offboarding', purgeCachedContent: true },
    );
    expect(res.disconnected).toBe(true);
    expect(disconnectCalls).toBe(1);
    expect(purgeCalls).toBe(1);
    expect(connections[0].status).toBe(GoogleConnectionStatus.DISCONNECTED);
    expect(assignments[0].isActive).toBe(false);
    expect(clientMemberships[0].status).toBe(MembershipStatus.REVOKED);
    expect(auditLogs.some((a) => a.action === 'AGENCY_CLIENT_DISCONNECTED')).toBe(
      true,
    );
  });

  it('purges only Google API cached content past 30-day retention expiry', async () => {
    const now = new Date('2026-12-05T12:00:00Z');
    const expiredAt = new Date(now.getTime() - 2 * 86400 * 1000);
    const freshAt = computeRetentionExpiry(now);
    expect(Math.round((freshAt.getTime() - now.getTime()) / 86400000)).toBe(
      GBP_CONTENT_RETENTION_DAYS,
    );

    // Verify 7-business-day SLA skips Saturday/Sunday
    const friday = new Date('2026-12-04T10:00:00Z');
    const due = addBusinessDays(friday, 7);
    expect(due.toISOString().slice(0, 10)).toBe('2026-12-15');

    const reviews = [
      { id: 'r-expired', organizationId: 'org-1', retentionExpiresAt: expiredAt },
      { id: 'r-fresh', organizationId: 'org-1', retentionExpiresAt: freshAt },
    ];
    const media = [
      { id: 'm-expired', organizationId: 'org-1', retentionExpiresAt: expiredAt },
    ];
    const posts: any[] = [];
    const metrics: any[] = [];
    const locations = [
      {
        id: 'l-expired',
        organizationId: 'org-1',
        retentionExpiresAt: expiredAt,
        description: 'Cached desc',
      },
    ];

    const prismaInMem = new InMemoryPrismaService();
    const auditService = new AuditService(
      prismaInMem as unknown as PrismaService,
      new DatabaseService(prismaInMem as unknown as PrismaService),
    );

    const mockPrisma: any = {
      $transaction: async (fn: any) => fn(mockPrisma),
      review: {
        deleteMany: async ({ where }: any) => {
          const before = reviews.length;
          const remaining = reviews.filter(
            (r) => !(r.retentionExpiresAt < where.retentionExpiresAt.lt),
          );
          reviews.splice(0, reviews.length, ...remaining);
          return { count: before - reviews.length };
        },
      },
      businessMedia: {
        deleteMany: async ({ where }: any) => {
          const before = media.length;
          const remaining = media.filter(
            (m) => !(m.retentionExpiresAt < where.retentionExpiresAt.lt),
          );
          media.splice(0, media.length, ...remaining);
          return { count: before - media.length };
        },
      },
      businessPost: { deleteMany: async () => ({ count: posts.length }) },
      locationPerformance: { deleteMany: async () => ({ count: metrics.length }) },
      location: {
        updateMany: async ({ where, data }: any) => {
          let count = 0;
          for (const l of locations) {
            if (l.retentionExpiresAt < where.retentionExpiresAt.lt) {
              Object.assign(l, data);
              count++;
            }
          }
          return { count };
        },
      },
      googleRetentionAudit: {
        create: async ({ data }: any) => ({ id: 'ret-1', ...data }),
      },
    };

    const retentionService = new GbpRetentionService(mockPrisma, auditService);
    const audit = await retentionService.purgeExpiredContent('org-1', 'user-1');

    expect(audit.expiredReviewsPurged).toBe(1);
    expect(audit.expiredMediaPurged).toBe(1);
    expect(audit.locationsScrubbed).toBe(1);
    expect(reviews).toHaveLength(1);
    expect(reviews[0].id).toBe('r-fresh');
    expect(locations[0].description).toBeNull();
  });

  it('rejects assigning VIEWER elevated publish permissions or cross-tenant locations', async () => {
    const mockPrisma = {
      location: {
        findFirst: async ({ where }: any) =>
          where.organizationId === 'org-1' && where.id === 'loc-1'
            ? { id: 'loc-1', name: 'Main' }
            : null,
      },
      organizationMembership: {
        findFirst: async () => ({ id: 'mem-v', role: OrganizationRole.VIEWER }),
      },
    } as unknown as PrismaService;

    const service = new LocationAssignmentsService(
      mockPrisma,
      { record: async () => undefined } as unknown as AuditService,
    );

    const ctx = {
      organizationId: 'org-1',
      organizationName: 'Org',
      organizationSlug: 'org',
      organizationStatus: OrganizationStatus.ACTIVE,
      organizationType: OrganizationType.BUSINESS,
      membershipId: 'mem-owner',
      role: OrganizationRole.OWNER,
    };

    await expect(
      service.assignLocation(ctx, 'user-owner', {
        locationId: 'loc-other-org',
        membershipId: 'mem-v',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.assignLocation(ctx, 'user-owner', {
        locationId: 'loc-1',
        membershipId: 'mem-v',
        canPublishReply: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
