import { InMemoryPrismaService } from '../../test/helpers/in-memory-prisma.js';
import { DatabaseService } from '../database/database.service.js';
import { AuditActorType } from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from './audit.service.js';

describe('AuditService', () => {
  let prisma: InMemoryPrismaService;
  let auditService: AuditService;

  beforeEach(() => {
    prisma = new InMemoryPrismaService();
    const database = new DatabaseService(prisma as unknown as PrismaService);
    auditService = new AuditService(prisma as unknown as PrismaService, database);
  });

  it('redacts sensitive fields recursively before persisting audit metadata', async () => {
    await auditService.record({
      actorType: AuditActorType.USER,
      userId: 'user-1',
      organizationId: 'org-1',
      action: 'TEST_ACTION',
      resourceType: 'User',
      resourceId: 'user-1',
      ipAddress: '127.0.0.1',
      metadata: {
        email: 'alice@example.com',
        password: 'plain-password',
        refreshToken: 'secret-refresh-jwt',
        nested: {
          apiKey: 'gemini-secret-key',
          safeField: 'kept-intact',
        },
      },
    });

    expect(prisma.auditLogs).toHaveLength(1);
    expect(prisma.auditLogs[0].metadata).toEqual({
      email: 'alice@example.com',
      password: '[REDACTED]',
      refreshToken: '[REDACTED]',
      nested: {
        apiKey: '[REDACTED]',
        safeField: 'kept-intact',
      },
    });
  });
});
