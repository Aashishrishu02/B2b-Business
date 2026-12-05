import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { OrganizationType } from '../../generated/prisma/enums.js';

export class CreateOrganizationDto {
  @ApiProperty({ example: 'Acme Dental Group' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({
    example: 'acme-dental-group',
    description: 'Lowercase alphanumeric slug with hyphens',
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message:
      'slug must contain only lowercase letters, numbers, and single hyphens',
  })
  slug?: string;

  @ApiPropertyOptional({
    enum: OrganizationType,
    default: OrganizationType.BUSINESS,
    description: 'BUSINESS for self-service owners; AGENCY for client workspaces',
  })
  @IsOptional()
  @IsEnum(OrganizationType)
  type?: OrganizationType;
}
