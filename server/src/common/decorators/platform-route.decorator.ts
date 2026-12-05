import { SetMetadata } from '@nestjs/common';
import { IS_PLATFORM_ROUTE_KEY } from '../constants/roles.constants.js';

export const PlatformRoute = (): ReturnType<typeof SetMetadata> =>
  SetMetadata(IS_PLATFORM_ROUTE_KEY, true);
