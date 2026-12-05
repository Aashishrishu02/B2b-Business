import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type {
  OrganizationContext,
  RequestWithContext,
} from '../types/auth.types.js';

export const CurrentOrganization = createParamDecorator(
  (
    data: keyof OrganizationContext | undefined,
    ctx: ExecutionContext,
  ):
    | OrganizationContext
    | OrganizationContext[keyof OrganizationContext]
    | undefined => {
    const request = ctx.switchToHttp().getRequest<RequestWithContext>();
    const org = request.organizationContext;
    if (!org) {
      return undefined;
    }
    return data ? org[data] : org;
  },
);
