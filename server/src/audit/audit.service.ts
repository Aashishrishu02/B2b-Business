import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { AuditActorType } from '../generated/prisma/enums.js';
import { DatabaseService } from '../database/database.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueryAuditLogsDto } from './dto/query-audit-logs.dto.js';

export type AuditDbClient = Pick<PrismaService, 'auditLog'> | Prisma.TransactionClient;

export interface RecordAuditInput {
  actorType: AuditActorType;
  userId?: string | null;
  platformAdminId?: string | null;
  organizationId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown> | null;
}

const SENSITIVE_KEY_PATTERN =
  /password|passcode|secret|token|authorization|cookie|apikey|api_key|privatekey|private_key|refresh/i;

@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly database: DatabaseService,
  ) {}

  sanitizeMetadata(
    input: Record<string, unknown> | null | undefined,
  ): Prisma.InputJsonValue | undefined {
    if (!input) {
      return undefined;
    }
    return this.sanitizeValue(input) as Prisma.InputJsonValue;
  }

  private sanitizeValue(value: unknown, depth = 0): unknown {
    if (depth > 5) {
      return '[TRUNCATED]';
    }
    if (value === null || value === undefined) {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.sanitizeValue(item, depth + 1));
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (typeof value === 'object') {
      const sanitized: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(
        value as Record<string, unknown>,
      )) {
        if (SENSITIVE_KEY_PATTERN.test(key)) {
          sanitized[key] = '[REDACTED]';
        } else {
          sanitized[key] = this.sanitizeValue(val, depth + 1);
        }
      }
      return sanitized;
    }
    return value;
  }

  async record(
    input: RecordAuditInput,
    db: AuditDbClient = this.prisma,
  ): Promise<void> {
    const metadata = this.sanitizeMetadata(input.metadata);

    await db.auditLog.create({
      data: {
        actorType: input.actorType,
        userId: input.userId ?? null,
        platformAdminId: input.platformAdminId ?? null,
        organizationId: input.organizationId ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        ...(metadata !== undefined ? { metadata } : {}),
      },
    });
  }

  async listOrganizationLogs(
    organizationId: string,
    query: QueryAuditLogsDto,
  ) {
    const { page, limit, skip, take } = this.database.buildPagination(query);

    const where: Prisma.AuditLogWhereInput = {
      organizationId,
      ...(query.action ? { action: query.action } : {}),
      ...(query.resourceType ? { resourceType: query.resourceType } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          actorType: true,
          userId: true,
          platformAdminId: true,
          organizationId: true,
          action: true,
          resourceType: true,
          resourceId: true,
          ipAddress: true,
          metadata: true,
          createdAt: true,
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async listPlatformLogs(
    query: QueryAuditLogsDto & {
      organizationId?: string;
      organizationIds?: string[];
      startDate?: Date;
      endDate?: Date;
    },
  ) {
    const { page, limit, skip, take } = this.database.buildPagination(query);

    if (query.organizationIds && query.organizationIds.length === 0) {
      return {
        items: [],
        meta: {
          page,
          limit,
          total: 0,
          totalPages: 0,
        },
      };
    }

    const where: Prisma.AuditLogWhereInput = {
      ...(query.organizationId
        ? { organizationId: query.organizationId }
        : query.organizationIds
          ? { organizationId: { in: query.organizationIds } }
          : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.resourceType ? { resourceType: query.resourceType } : {}),
      ...(query.startDate || query.endDate
        ? {
            createdAt: {
              ...(query.startDate ? { gte: query.startDate } : {}),
              ...(query.endDate ? { lte: query.endDate } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          actorType: true,
          userId: true,
          platformAdminId: true,
          organizationId: true,
          action: true,
          resourceType: true,
          resourceId: true,
          ipAddress: true,
          metadata: true,
          createdAt: true,
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
