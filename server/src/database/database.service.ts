import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface PaginationParams {
  page?: number;
  limit?: number;
}

@Injectable()
export class DatabaseService {
  constructor(private readonly prisma: PrismaService) {}

  get client(): PrismaService {
    return this.prisma;
  }

  async runInTransaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction((tx) => fn(tx));
  }

  buildPagination(params: PaginationParams): {
    page: number;
    limit: number;
    skip: number;
    take: number;
  } {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 20));
    return {
      page,
      limit,
      skip: (page - 1) * limit,
      take: limit,
    };
  }
}
