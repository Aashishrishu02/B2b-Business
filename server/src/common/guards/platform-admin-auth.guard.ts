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

    const admin = await this.prisma.platformAdmin.findUnique({
      where: { id: payload.sub },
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

    request.platformAdmin = {
      id: admin.id,
      email: admin.email,
      name: admin.name,
      role: admin.role,
      status: admin.status,
      mustChangePassword: admin.mustChangePassword,
    };

    if (admin.mustChangePassword && this.reflector) {
      const allowPasswordChange =
        this.reflector.getAllAndOverride<boolean>(
          ALLOW_PASSWORD_CHANGE_KEY,
          [context.getHandler(), context.getClass()],
        ) ?? false;

      if (!allowPasswordChange) {
        throw new ForbiddenException({
          message:
            'Temporary password change is required before accessing platform console resources',
          error: 'Password Change Required',
          code: 'PASSWORD_CHANGE_REQUIRED',
        });
      }
    }

    return true;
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
