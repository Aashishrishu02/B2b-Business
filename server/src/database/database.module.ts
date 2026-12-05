import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DatabaseService } from './database.service.js';

@Global()
@Module({
  imports: [PrismaModule],
  providers: [DatabaseService],
  exports: [PrismaModule, DatabaseService],
})
export class DatabaseModule {}
