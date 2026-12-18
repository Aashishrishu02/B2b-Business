import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { isUUID } from 'class-validator';
import { PlatformAdminStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RedisService } from '../../queue/redis.service.js';
import {
  JWT_ISSUER,
  JWT_PLATFORM_AUDIENCE,
} from '../constants/api.constants.js';
import { ALLOW_PASSWORD_CHANGE_KEY } from '../constants/roles.constants.js';
import type {
  PlatformAccessTokenPayload,
  RequestWithContext,
} from '../types/auth.types.js';

@Injectable()
export class PlatformAdminAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    @Optional() private readonly reflector?: Reflector,
    @Optional() private readonly redis?: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithContext>();
    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException(
        'Missing platform admin bearer access token',
      );
    }

    let payload: PlatformAccessTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<PlatformAccessTokenPayload>(
        token,
        {
          secret: this.configService.getOrThrow<string>('jwt.accessSecret'),
          issuer: JWT_ISSUER,
          audience: JWT_PLATFORM_AUDIENCE,
        },
      );
    } catch {
      throw new UnauthorizedException(
        'Invalid or expired platform admin access token',
      );
    }

    if (
      payload.tokenType !== 'access' ||
      payload.scope !== 'platform' ||
      !payload.sub ||
      !isUUID(payload.sub)
    ) {
      throw new UnauthorizedException('Invalid platform token scope');
    }

    const admin = await this.loadAdmin(payload.sub);

    if (!admin || admin.status !== PlatformAdminStatus.ACTIVE) {
      throw new UnauthorizedException(
        'Platform admin account is inactive or not found',
      );
    }

    if (
      (payload.sv ?? 1) !== (admin.sessionVersion ?? 1)
    ) {
      throw new UnauthorizedException(
        'Platform session has been invalidated due to access or security changes',
      );
    }

    const allowPasswordChange =
      this.reflector?.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? false;

    request.platformAdmin = {
      id: admin.id,
      email: admin.email,
      name: admin.name,
      role: admin.role,
      status: admin.status,
      mustChangePassword: Boolean(admin.mustChangePassword),
    };

    if (admin.mustChangePassword && !allowPasswordChange) {
      throw new ForbiddenException({
        message: 'Password change is required before accessing platform resources',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
    }

    return true;
  }

  private async loadAdmin(adminId: string) {
    const client = this.redis?.getClient();
    const canCache =
      process.env.READ_CACHE_ENABLED !== 'false' &&
      client &&
      client.status === 'ready';
    const prefix = process.env.READ_CACHE_NAMESPACE || 'b2b:read:v1';

    let cacheKey: string | null = null;
    if (canCache) {
      try {
        const epoch = (await client.get(`${prefix}:epoch`)) ?? '0';
        cacheKey = `${prefix}:admin:${epoch}:${adminId}`;
        const cached = await client.get(cacheKey);
        if (cached) {
          return JSON.parse(cached) as {
            id: string;
            email: string;
            name: string;
            role: any;
            status: PlatformAdminStatus;
            mustChangePassword: boolean;
            sessionVersion: number;
          };
        }
      } catch {
        cacheKey = null;
      }
    }

    const admin = await this.prisma.platformAdmin.findUnique({
      where: { id: adminId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        status: true,
        mustChangePassword: true,
        sessionVersion: true,
      },
    });

    if (admin && cacheKey && client) {
      await client
        .set(cacheKey, JSON.stringify(admin), 'EX', 120)
        .catch(() => undefined);
    }

    return admin;
  }

  private extractBearerToken(request: RequestWithContext): string | null {
    const authHeader = request.headers.authorization;
    if (!authHeader || typeof authHeader !== 'string') {
      return null;
    }
    const [scheme, token] = authHeader.split(' ');
    if (scheme !== 'Bearer' || !token) {
      return null;
    }
    return token.trim();
  }
}
