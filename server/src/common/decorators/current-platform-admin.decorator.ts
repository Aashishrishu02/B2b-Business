import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type {
  AuthenticatedPlatformAdmin,
  RequestWithContext,
} from '../types/auth.types.js';

export const CurrentPlatformAdmin = createParamDecorator(
  (
    data: keyof AuthenticatedPlatformAdmin | undefined,
    ctx: ExecutionContext,
  ):
    | AuthenticatedPlatformAdmin
    | AuthenticatedPlatformAdmin[keyof AuthenticatedPlatformAdmin]
    | undefined => {
    const request = ctx.switchToHttp().getRequest<RequestWithContext>();
    const admin = request.platformAdmin;
    if (!admin) {
      return undefined;
    }
    return data ? admin[data] : admin;
  },
);
