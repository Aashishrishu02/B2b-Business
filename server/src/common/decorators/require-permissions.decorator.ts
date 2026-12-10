import { SetMetadata } from '@nestjs/common';
import type { PermissionKey } from '../constants/permissions.constants.js';
import { REQUIRED_PERMISSIONS_KEY } from '../constants/roles.constants.js';

export const RequirePermissions = (...permissions: PermissionKey[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);
