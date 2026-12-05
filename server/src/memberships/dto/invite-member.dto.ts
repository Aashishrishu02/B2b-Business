import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsEnum } from 'class-validator';
import { OrganizationRole } from '../../generated/prisma/enums.js';

export class InviteMemberDto {
  @ApiProperty({ example: 'colleague@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ enum: OrganizationRole, default: OrganizationRole.STAFF })
  @IsEnum(OrganizationRole)
  role: OrganizationRole = OrganizationRole.STAFF;
}
