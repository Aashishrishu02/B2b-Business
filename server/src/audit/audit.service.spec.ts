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

  it('uses the provided transaction client instead of root prisma when recording transactional audits', async () => {
    const rootCreate = vi.spyOn(prisma.auditLog, 'create');
    const txAuditLogs: Array<Record<string, unknown>> = [];
    const txDb = {
      auditLog: {
        create: vi.fn(async (args: { data: Record<string, unknown> }) => {
          txAuditLogs.push(args.data);
          return args.data;
        }),
      },
    };

    await auditService.record(
      {
        actorType: AuditActorType.USER,
        userId: 'user-tx',
        organizationId: 'org-tx',
        action: 'TX_SCOPED_AUDIT',
        resourceType: 'PaymentTransaction',
        resourceId: 'tx-1',
      },
      txDb as never,
    );

    expect(txDb.auditLog.create).toHaveBeenCalledTimes(1);
    expect(rootCreate).not.toHaveBeenCalled();
    expect(txAuditLogs).toHaveLength(1);
    expect(prisma.auditLogs).toHaveLength(0);
  });
});
