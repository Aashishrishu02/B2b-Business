import { Global, Module } from '@nestjs/common';
import {
  PlatformPermissionsGuard,
  TenantPermissionsGuard,
} from './permissions.guard.js';
import { PermissionsService } from './permissions.service.js';

@Global()
@Module({
  providers: [
    PermissionsService,
    TenantPermissionsGuard,
    PlatformPermissionsGuard,
  ],
  exports: [
    PermissionsService,
    TenantPermissionsGuard,
    PlatformPermissionsGuard,
  ],
})
export class PermissionsModule {}
