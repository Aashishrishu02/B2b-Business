import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { InMemoryPrismaService } from '../../test/helpers/in-memory-prisma.js';
import { AuditService } from '../audit/audit.service.js';
import { DatabaseService } from '../database/database.service.js';
import {
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
} from '../generated/prisma/enums.js';
import { MembershipsService } from '../memberships/memberships.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { OrganizationsService } from './organizations.service.js';

describe('OrganizationsService & MembershipsService', () => {
  let prisma: InMemoryPrismaService;
  let organizationsService: OrganizationsService;
  let membershipsService: MembershipsService;

  beforeEach(() => {
    prisma = new InMemoryPrismaService();
    const database = new DatabaseService(prisma as unknown as PrismaService);
    const auditService = new AuditService(
      prisma as unknown as PrismaService,
      database,
    );
    organizationsService = new OrganizationsService(
      prisma as unknown as PrismaService,
      auditService,
    );
    membershipsService = new MembershipsService(
      prisma as unknown as PrismaService,
      auditService,
    );
  });

  it('creates an organization with the creator as active OWNER and supports multi-org roles', async () => {
    const userA = await prisma.user.create({
      data: { email: 'a@example.com', name: 'User A', passwordHash: 'h' },
    });
    const userB = await prisma.user.create({
      data: { email: 'b@example.com', name: 'User B', passwordHash: 'h' },
    });

    const org1 = await organizationsService.createOrganization(
      userA.id as string,
      { name: 'Acme Dental' },
    );
    expect(org1.membership.role).toBe(OrganizationRole.OWNER);
    expect(org1.membership.status).toBe(MembershipStatus.ACTIVE);

    const org2 = await organizationsService.createOrganization(
      userB.id as string,
      { name: 'Beacon Bakery' },
    );

    // User A is invited to Org 2 as VIEWER and accepts
    const invite = await membershipsService.inviteOrAddMember(
      {
        organizationId: org2.organization.id,
        organizationName: org2.organization.name,
        organizationSlug: org2.organization.slug,
        organizationStatus: OrganizationStatus.ACTIVE,
        membershipId: org2.membership.id,
        role: OrganizationRole.OWNER,
      },
      userB.id as string,
      { email: 'a@example.com', role: OrganizationRole.VIEWER },
    );

    expect(invite.status).toBe(MembershipStatus.INVITED);

    await membershipsService.acceptInvitation(userA.id as string, invite.id);

    const userAOrgs = await organizationsService.listUserOrganizations(
      userA.id as string,
    );
    expect(userAOrgs).toHaveLength(2);
    expect(userAOrgs.map((o) => o.membership.role)).toEqual([
      OrganizationRole.OWNER,
      OrganizationRole.VIEWER,
    ]);
  });

  it('prevents removing or demoting the last OWNER and blocks ADMIN from escalating to OWNER', async () => {
    const owner = await prisma.user.create({
      data: { email: 'owner@example.com', name: 'Owner', passwordHash: 'h' },
    });
    const admin = await prisma.user.create({
      data: { email: 'admin@example.com', name: 'Admin', passwordHash: 'h' },
    });

    const org = await organizationsService.createOrganization(
      owner.id as string,
      { name: 'Solo Org' },
    );

    const ownerCtx = {
      organizationId: org.organization.id,
      organizationName: org.organization.name,
      organizationSlug: org.organization.slug,
      organizationStatus: OrganizationStatus.ACTIVE,
      membershipId: org.membership.id,
      role: OrganizationRole.OWNER,
    };

    // Cannot demote last active OWNER
    await expect(
      membershipsService.updateMember(
        ownerCtx,
        owner.id as string,
        org.membership.id,
        { role: OrganizationRole.ADMIN },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Cannot remove last active OWNER
    await expect(
      membershipsService.removeMember(
        ownerCtx,
        owner.id as string,
        org.membership.id,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Add an ADMIN via invitation + user acceptance
    const adminMembership = await membershipsService.inviteOrAddMember(
      ownerCtx,
      owner.id as string,
      {
        email: 'admin@example.com',
        role: OrganizationRole.ADMIN,
      },
    );
    await membershipsService.acceptInvitation(
      admin.id as string,
      adminMembership.id,
    );

    const adminCtx = {
      ...ownerCtx,
      membershipId: adminMembership.id,
      role: OrganizationRole.ADMIN,
    };

    // ADMIN cannot modify OWNER
    await expect(
      membershipsService.updateMember(
        adminCtx,
        admin.id as string,
        org.membership.id,
        { role: OrganizationRole.VIEWER },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Admin cannot force-activate a pending INVITED membership
    const staff = await prisma.user.create({
      data: { email: 'staff@example.com', name: 'Staff', passwordHash: 'h' },
    });
    const pendingInvite = await membershipsService.inviteOrAddMember(
      ownerCtx,
      owner.id as string,
      { email: 'staff@example.com', role: OrganizationRole.STAFF },
    );
    await expect(
      membershipsService.updateMember(
        ownerCtx,
        owner.id as string,
        pendingInvite.id,
        { status: MembershipStatus.ACTIVE },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(staff.id).toBeTruthy();
  });
});
