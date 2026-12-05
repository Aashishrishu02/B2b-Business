import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PlatformRole } from '../../generated/prisma/enums.js';
import { PLATFORM_ROLES_KEY } from '../constants/roles.constants.js';
import type { RequestWithContext } from '../types/auth.types.js';

@Injectable()
export class PlatformRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<PlatformRole[]>(
      PLATFORM_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithContext>();
    const admin = request.platformAdmin;

    if (!admin) {
      throw new ForbiddenException('Platform admin context is missing');
    }

    if (!requiredRoles.includes(admin.role)) {
      throw new ForbiddenException(
        'Insufficient platform permissions for this operation',
      );
    }

    return true;
  }
}
