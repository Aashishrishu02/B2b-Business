import { Module } from '@nestjs/common';
import {
  MembershipsController,
  UserMembershipsController,
} from './memberships.controller.js';
import { MembershipsService } from './memberships.service.js';

@Module({
  controllers: [MembershipsController, UserMembershipsController],
  providers: [MembershipsService],
  exports: [MembershipsService],
})
export class MembershipsModule {}
