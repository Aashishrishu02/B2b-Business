import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  AgencyClientStatus,
  ClientAccessRole,
  MembershipStatus,
} from '../../generated/prisma/enums.js';

export class CreateAgencyClientDto {
  @ApiProperty({ example: 'Sunrise Dental Clinic' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'sunrise-dental-clinic' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message:
      'slug must contain only lowercase letters, numbers, and single hyphens',
  })
  slug?: string;

  @ApiPropertyOptional({ example: 'Dr. Priya Nair' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  contactName?: string;

  @ApiPropertyOptional({ example: 'owner@sunrisedental.com' })
  @IsOptional()
  @IsEmail()
  contactEmail?: string;

  @ApiPropertyOptional({ example: 'CRM-4821' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  externalRef?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class UpdateAgencyClientDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  contactName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  contactEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  externalRef?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiPropertyOptional({ enum: AgencyClientStatus })
  @IsOptional()
  @IsEnum(AgencyClientStatus)
  status?: AgencyClientStatus;
}

export class CreateClientInvitationDto {
  @ApiProperty({ example: 'client.owner@sunrisedental.com' })
  @IsEmail()
  email!: string;

  @ApiPropertyOptional({
    enum: ClientAccessRole,
    default: ClientAccessRole.CLIENT_OWNER,
  })
  @IsOptional()
  @IsEnum(ClientAccessRole)
  clientRole?: ClientAccessRole;
}

export class AcceptClientInvitationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  token!: string;
}

export class UpdateClientMembershipDto {
  @ApiPropertyOptional({ enum: ClientAccessRole })
  @IsOptional()
  @IsEnum(ClientAccessRole)
  clientRole?: ClientAccessRole;

  @ApiPropertyOptional({ enum: MembershipStatus })
  @IsOptional()
  @IsEnum(MembershipStatus)
  status?: MembershipStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  canViewAnalytics?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  canViewReviews?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  canDraftReplies?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  canPublishReplies?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  canManageConnections?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  canTriggerSync?: boolean;
}

export class AssignLocationDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  locationId!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'OrganizationMembership ID for team member assignment',
  })
  @IsOptional()
  @IsUUID()
  membershipId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'AgencyClient ID for client workspace mapping',
  })
  @IsOptional()
  @IsUUID()
  agencyClientId?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  canView?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  canSync?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  canDraftReply?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  canPublishReply?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  canManageSettings?: boolean;
}

export class DisconnectClientDto {
  @ApiPropertyOptional({
    example: 'Client contract terminated; disassociating GBP access',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  purgeCachedContent?: boolean;
}

export class ListLocationAssignmentsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  agencyClientId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  membershipId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  includeInactive?: boolean;
}
