import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  LocationAccessMode,
  OrganizationRole,
  PlatformAdminStatus,
  PlatformRole,
  UserStatus,
} from '../../generated/prisma/enums.js';

export type ManagedAccountKind = 'BUSINESS_USER' | 'PLATFORM_MANAGER';

export class BusinessLocationAssignmentInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  organizationId!: string;

  @ApiProperty({ enum: ['ALL_LOCATIONS', 'SELECTED_LOCATIONS'] })
  @IsIn(['ALL_LOCATIONS', 'SELECTED_LOCATIONS'])
  locationAccessMode!: LocationAccessMode;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  locationIds?: string[] = [];
}

export class QueryManagedUsersDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ enum: ['ALL', 'BUSINESS_USER', 'PLATFORM_MANAGER'] })
  @IsOptional()
  @IsIn(['ALL', 'BUSINESS_USER', 'PLATFORM_MANAGER'])
  accountKind?: 'ALL' | ManagedAccountKind = 'ALL';

  @ApiPropertyOptional({ enum: ['ALL', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'] })
  @IsOptional()
  @IsIn(['ALL', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'])
  status?: 'ALL' | UserStatus | PlatformAdminStatus = 'ALL';

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}

export class CreateManagedUserDto {
  @ApiProperty({ example: 'Priya Sharma' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: 'priya@abcrestaurant.com' })
  @IsEmail()
  @MaxLength(160)
  email!: string;

  @ApiProperty({ description: 'Temporary password (never returned in API responses)' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, {
    message:
      'Temporary password must contain uppercase, lowercase letters, and at least one number',
  })
  temporaryPassword!: string;

  @ApiProperty({ enum: ['BUSINESS_USER', 'PLATFORM_MANAGER'] })
  @IsIn(['BUSINESS_USER', 'PLATFORM_MANAGER'])
  accountKind!: ManagedAccountKind;

  @ApiProperty({
    description:
      'ADMIN | BUSINESS_MANAGER | BUSINESS_STAFF | BUSINESS_VIEWER | MANAGER | STAFF | VIEWER | PLATFORM_MANAGER',
  })
  @IsString()
  @IsNotEmpty()
  role!: OrganizationRole | PlatformRole;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'SUSPENDED', 'DEACTIVATED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED', 'DEACTIVATED'])
  status?: UserStatus | PlatformAdminStatus;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  assignedBusinessIds?: string[] = [];

  @ApiPropertyOptional({ type: [BusinessLocationAssignmentInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BusinessLocationAssignmentInputDto)
  businessAssignments?: BusinessLocationAssignmentInputDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  selectedPermissions?: string[];
}

export class UpdateManagedUserDto {
  @ApiPropertyOptional({ example: 'Priya Sharma' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  role?: OrganizationRole | PlatformRole;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'SUSPENDED', 'DEACTIVATED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED', 'DEACTIVATED'])
  status?: UserStatus | PlatformAdminStatus;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  assignedBusinessIds?: string[];

  @ApiPropertyOptional({ type: [BusinessLocationAssignmentInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BusinessLocationAssignmentInputDto)
  businessAssignments?: BusinessLocationAssignmentInputDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  selectedPermissions?: string[];

  @ApiPropertyOptional({
    description: 'Set a new temporary password and force password change on next login',
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, {
    message:
      'Temporary password must contain uppercase, lowercase letters, and at least one number',
  })
  temporaryPassword?: string;
}

export class RevokeManagedAccessDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  revokeAll?: boolean = false;
}

export class PlatformChangePasswordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;

  @ApiProperty({ minLength: 10, maxLength: 128 })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, {
    message:
      'New password must contain uppercase, lowercase letters, and at least one number',
  })
  newPassword!: string;
}
