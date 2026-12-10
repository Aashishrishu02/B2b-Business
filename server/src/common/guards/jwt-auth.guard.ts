import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { isUUID } from 'class-validator';
import { UserStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  JWT_ISSUER,
  JWT_USER_AUDIENCE,
} from '../constants/api.constants.js';
import {
  ALLOW_PASSWORD_CHANGE_KEY,
  IS_PLATFORM_ROUTE_KEY,
  IS_PUBLIC_KEY,
} from '../constants/roles.constants.js';
import type {
  RequestWithContext,
  UserAccessTokenPayload,
} from '../types/auth.types.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const isPlatformRoute = this.reflector.getAllAndOverride<boolean>(
      IS_PLATFORM_ROUTE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isPlatformRoute) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithContext>();
    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException('Missing bearer access token');
    }

    let payload: UserAccessTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<UserAccessTokenPayload>(
        token,
        {
          secret: this.configService.getOrThrow<string>('jwt.accessSecret'),
          issuer: JWT_ISSUER,
          audience: JWT_USER_AUDIENCE,
        },
      );
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    if (
      payload.tokenType !== 'access' ||
      payload.scope !== 'user' ||
      !payload.sub ||
      !isUUID(payload.sub)
    ) {
      throw new UnauthorizedException('Invalid token scope');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        name: true,
        isEmailVerified: true,
        status: true,
        mustChangePassword: true,
        sessionVersion: true,
      },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('User account is inactive or not found');
    }

    if (
      (payload.sv ?? 1) !== (user.sessionVersion ?? 1)
    ) {
      throw new UnauthorizedException(
        'Session has been invalidated due to access or security changes',
      );
    }

    request.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      isEmailVerified: user.isEmailVerified,
      status: user.status,
      mustChangePassword: user.mustChangePassword,
    };

    if (user.mustChangePassword) {
      const allowPasswordChange =
        this.reflector.getAllAndOverride<boolean>(
          ALLOW_PASSWORD_CHANGE_KEY,
          [context.getHandler(), context.getClass()],
        ) ?? false;

      if (!allowPasswordChange) {
        throw new ForbiddenException({
          message:
            'Temporary password change is required before accessing workspace resources',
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
