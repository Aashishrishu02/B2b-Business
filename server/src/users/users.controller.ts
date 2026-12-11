import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowPasswordChange } from '../common/decorators/allow-password-change.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type {
  AuthenticatedUser,
  RequestWithContext,
} from '../common/types/auth.types.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { UsersService } from './users.service.js';

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @AllowPasswordChange()
  @Get('me')
  @ApiOperation({ summary: 'Get authenticated user profile' })
  async getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.usersService.findByIdOrThrow(user.id);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Update authenticated user profile' })
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
    @Req() req: RequestWithContext,
  ) {
    return this.usersService.updateProfile(user.id, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @AllowPasswordChange()
  @Post('me/change-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Change authenticated user password and revoke active sessions',
  })
  async changePassword(
    @CurrentUser() _user: AuthenticatedUser,
    @Body() _dto: ChangePasswordDto,
    @Req() _req: RequestWithContext,
  ) {
    throw new ForbiddenException(
      'Self-service password changes are disabled. Contact your Super Admin to reset your password.',
    );
  }
}
