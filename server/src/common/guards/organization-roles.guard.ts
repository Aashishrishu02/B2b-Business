import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { OrganizationRole } from '../../generated/prisma/enums.js';
import {
  hasOrganizationRole,
  ORG_ROLES_KEY,
} from '../constants/roles.constants.js';
import { TenantAccessDeniedException } from '../exceptions/app.exceptions.js';
import type { RequestWithContext } from '../types/auth.types.js';

@Injectable()
export class OrganizationRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<OrganizationRole[]>(
      ORG_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    const request = context.switchToHttp().getRequest<RequestWithContext>();
    const orgContext = request.organizationContext;

    if (!orgContext) {
      throw new TenantAccessDeniedException();
    }

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    if (!hasOrganizationRole(orgContext.role, requiredRoles)) {
      throw new ForbiddenException(
        `Insufficient organization role (${orgContext.role}) for this operation`,
      );
    }

    return true;
  }
}
