import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PermissionKey } from '../common/constants/permissions.constants.js';
import {
  PLATFORM_ROLES_KEY,
  REQUIRED_PERMISSIONS_KEY,
} from '../common/constants/roles.constants.js';
import { TenantAccessDeniedException } from '../common/exceptions/app.exceptions.js';
import type { RequestWithContext } from '../common/types/auth.types.js';
import { PlatformRole } from '../generated/prisma/enums.js';
import { PermissionsService } from './permissions.service.js';

@Injectable()
export class TenantPermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissionsService: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required =
      this.reflector.getAllAndOverride<PermissionKey[]>(
        REQUIRED_PERMISSIONS_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? [];

    const request = context.switchToHttp().getRequest<RequestWithContext>();
    const user = request.user;
    const org = request.organizationContext;

    if (!user || !org) {
      throw new TenantAccessDeniedException();
    }

    const effective = await this.permissionsService.assertTenantPermissions(
      user.id,
      org.organizationId,
      org.role,
      required,
    );

    request.organizationContext = {
      ...org,
      effectivePermissions: effective,
    };
    return true;
  }
}

@Injectable()
export class PlatformPermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissionsService: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<PlatformRole[]>(
      PLATFORM_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    const requiredPermissions =
      this.reflector.getAllAndOverride<PermissionKey[]>(
        REQUIRED_PERMISSIONS_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? [];

    const request = context.switchToHttp().getRequest<RequestWithContext>();
    const admin = request.platformAdmin;

    if (!admin) {
      throw new ForbiddenException('Platform admin context is missing');
    }

    if (admin.role === PlatformRole.SUPER_ADMIN) {
      return true;
    }

    if (
      requiredRoles &&
      requiredRoles.length > 0 &&
      !requiredRoles.includes(admin.role)
    ) {
      throw new ForbiddenException(
        'Insufficient platform permissions for this operation',
      );
    }

    const rawParamOrgId = request.params?.organizationId;
    const targetOrgId = Array.isArray(rawParamOrgId)
      ? rawParamOrgId[0]
      : rawParamOrgId;

    await this.permissionsService.assertPlatformAccess(
      admin.id,
      admin.role,
      requiredPermissions,
      targetOrgId,
    );

    return true;
  }
}
