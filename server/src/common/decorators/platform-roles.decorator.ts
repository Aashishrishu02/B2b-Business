import { SetMetadata } from '@nestjs/common';
import type { PlatformRole } from '../../generated/prisma/enums.js';
import { PLATFORM_ROLES_KEY } from '../constants/roles.constants.js';

export const PlatformRoles = (
  ...roles: PlatformRole[]
): ReturnType<typeof SetMetadata> => SetMetadata(PLATFORM_ROLES_KEY, roles);
