import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import { AuditService } from '../audit/audit.service.js';
import { hashPassword, verifyPassword } from '../common/utils/crypto.util.js';
import { AuditActorType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';

export const USER_SAFE_SELECT = {
  id: true,
  email: true,
  name: true,
  isEmailVerified: true,
  emailVerifiedAt: true,
  status: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  async findByIdOrThrow(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: USER_SAFE_SELECT,
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { name: dto.name.trim() },
      select: USER_SAFE_SELECT,
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId,
      action: 'USER_PROFILE_UPDATED',
      resourceType: 'User',
      resourceId: userId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: { updatedFields: ['name'] },
    });

    return updated;
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<{ revokedSessionsCount: number; mustChangePassword: boolean }> {
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException(
        'New password must be different from current password',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const isValid = await verifyPassword(dto.currentPassword, user.passwordHash);
    if (!isValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const newHash = await hashPassword(dto.newPassword);
    const now = new Date();

    const [, revokedResult] = await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
          sessionVersion: { increment: 1 },
        },
      }),
      this.prisma.refreshSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId,
      action: 'USER_PASSWORD_CHANGED',
      resourceType: 'User',
      resourceId: userId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: { revokedSessionsCount: revokedResult.count },
    });

    await invalidateAnalyticsCache(this.redisService);

    return {
      revokedSessionsCount: revokedResult.count,
      mustChangePassword: false,
    };
  }
}
