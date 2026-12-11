import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AllowPasswordChange } from '../common/decorators/allow-password-change.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import type {
  AuthenticatedUser,
  RequestWithContext,
} from '../common/types/auth.types.js';
import { AuthService } from './auth.service.js';
import {
  GoogleAuthExchangeDto,
  GoogleAuthStartQueryDto,
} from './dto/google-auth.dto.js';
import { LoginDto } from './dto/login.dto.js';
import {
  ConfirmEmailVerificationDto,
  ConfirmPasswordResetDto,
  RequestPasswordResetDto,
} from './dto/recovery.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { RegisterDto } from './dto/register.dto.js';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('register')
  @ApiOperation({ summary: 'Register a new SaaS user account' })
  async register(@Body() dto: RegisterDto, @Req() req: RequestWithContext) {
    return this.authService.register(dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate with email and password' })
  async login(@Body() dto: LoginDto, @Req() req: RequestWithContext) {
    return this.authService.login(dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('team-login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Authenticate an internal team user (Admin, Manager, Staff, or Viewer) with email and password',
  })
  async teamLogin(@Body() dto: LoginDto, @Req() req: RequestWithContext) {
    return this.authService.teamLogin(dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Get('google/status')
  @ApiOperation({ summary: 'Check if Google Sign-In OAuth is configured' })
  googleStatus() {
    return this.authService.getGoogleLoginStatus();
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Get('google')
  @ApiOperation({
    summary: 'Generate Google OAuth 2.0 URL for workspace user login/signup',
  })
  async googleLoginUrl(@Query() query: GoogleAuthStartQueryDto) {
    return this.authService.createGoogleLoginUrl(query.returnPath);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('google/exchange')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Exchange a single-use Google login code for JWT session tokens',
  })
  async exchangeGoogleCode(@Body() dto: GoogleAuthExchangeDto) {
    return this.authService.exchangeGoogleAuthCode(dto.code);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate refresh token and issue new session tokens' })
  async refresh(@Body() dto: RefreshTokenDto, @Req() req: RequestWithContext) {
    return this.authService.refreshTokens(dto.refreshToken, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiBearerAuth()
  @AllowPasswordChange()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke the current refresh session' })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RefreshTokenDto,
    @Req() req: RequestWithContext,
  ) {
    return this.authService.logout(user.id, dto.refreshToken, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiBearerAuth()
  @AllowPasswordChange()
  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke all active refresh sessions for the user' })
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: RequestWithContext,
  ) {
    return this.authService.logoutAll(user.id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('password-reset/request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Request password reset (returns 503 if email delivery provider is not configured)',
  })
  async requestPasswordReset(
    @Body() _dto: RequestPasswordResetDto,
    @Req() _req: RequestWithContext,
  ) {
    throw new ForbiddenException(
      'Self-service password reset is disabled. Contact your Super Admin.',
    );
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('password-reset/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm password reset with a valid reset token' })
  async confirmPasswordReset(
    @Body() _dto: ConfirmPasswordResetDto,
    @Req() _req: RequestWithContext,
  ) {
    throw new ForbiddenException(
      'Self-service password reset is disabled. Contact your Super Admin.',
    );
  }

  @ApiBearerAuth()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('email-verification/request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Request email verification (returns 503 if email delivery provider is not configured)',
  })
  async requestEmailVerification(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: RequestWithContext,
  ) {
    return this.authService.requestEmailVerification(user.id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('email-verification/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify email address using a verification token' })
  async confirmEmailVerification(
    @Body() dto: ConfirmEmailVerificationDto,
    @Req() req: RequestWithContext,
  ) {
    return this.authService.confirmEmailVerification(dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
