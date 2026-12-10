import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import {
  MembershipStatus,
  OrganizationStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ORG_HEADER_KEY } from '../constants/api.constants.js';
import { TenantAccessDeniedException } from '../exceptions/app.exceptions.js';
import type { RequestWithContext } from '../types/auth.types.js';

@Injectable()
export class OrganizationMemberGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithContext>();
    const user = request.user;

    if (!user) {
      throw new UnauthorizedException('Authentication is required');
    }

    const rawParamId = request.params?.organizationId;
    const paramOrgId = Array.isArray(rawParamId) ? rawParamId[0] : rawParamId;
    const rawHeader = request.headers[ORG_HEADER_KEY];
    const headerOrgId = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (paramOrgId && headerOrgId && paramOrgId !== headerOrgId) {
      throw new BadRequestException(
        'Conflicting organizationId between route parameter and header',
      );
    }

    const organizationId = (paramOrgId ?? headerOrgId)?.trim();
    if (!organizationId) {
      throw new BadRequestException('Organization identifier is required');
    }

    if (!isUUID(organizationId)) {
      throw new BadRequestException('Invalid organization identifier format');
    }

    const membership = await this.prisma.organizationMembership.findUnique({
      where: {
        organizationId_userId: {
          organizationId,
          userId: user.id,
        },
      },
      select: {
        id: true,
        role: true,
        status: true,
        locationAccessMode: true,
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
            type: true,
            status: true,
          },
        },
      },
    });

    if (
      !membership ||
      membership.status !== MembershipStatus.ACTIVE ||
      membership.organization.status !== OrganizationStatus.ACTIVE
    ) {
      throw new TenantAccessDeniedException();
    }

    request.organizationContext = {
      organizationId: membership.organization.id,
      organizationName: membership.organization.name,
      organizationSlug: membership.organization.slug,
      organizationStatus: membership.organization.status,
      organizationType: membership.organization.type,
      membershipId: membership.id,
      role: membership.role,
      locationAccessMode: membership.locationAccessMode,
    };

    return true;
  }
}
