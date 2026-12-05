import { SetMetadata } from '@nestjs/common';
import type { OrganizationRole } from '../../generated/prisma/enums.js';
import { ORG_ROLES_KEY } from '../constants/roles.constants.js';

export const OrgRoles = (
  ...roles: OrganizationRole[]
): ReturnType<typeof SetMetadata> => SetMetadata(ORG_ROLES_KEY, roles);
