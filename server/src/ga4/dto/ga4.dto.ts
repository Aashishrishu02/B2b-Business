import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export const GA4_DATE_PRESETS = ['7d', '30d', '90d', 'custom'] as const;
export type Ga4DatePreset = (typeof GA4_DATE_PRESETS)[number];

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

export class Ga4ConnectQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  connectionId?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  returnPath?: string;
}

export class Ga4DiscoverPropertiesQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  connectionId?: string;
}

export class Ga4ListPropertiesQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  connectionId?: string;

  @ApiPropertyOptional({ enum: ['true', 'false', '1', '0'] })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  includeInactive?: string;
}

export class Ga4MapPropertyDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  connectionId!: string;

  @ApiProperty({ example: 'properties/123456789' })
  @IsString()
  @Matches(/^(properties\/)?\d{4,20}$/, {
    message: 'propertyId must be numeric or properties/<numericId>',
  })
  propertyId!: string;

  @ApiPropertyOptional({ maxLength: 160 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(160)
  displayName?: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isDefault?: boolean;
}

export class Ga4UpdatePropertyMappingDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isActive?: boolean;
}

export class Ga4ReportQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  propertyMappingId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ enum: GA4_DATE_PRESETS, default: '30d' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn([...GA4_DATE_PRESETS])
  days?: Ga4DatePreset;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: ['true', 'false', '1', '0'] })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  refresh?: 'true' | 'false' | '1' | '0';

  @ApiPropertyOptional({ maxLength: 120 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  channelSearch?: string;
}

export class Ga4RealtimeQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  propertyMappingId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ enum: ['true', 'false', '1', '0'] })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  refresh?: 'true' | 'false' | '1' | '0';
}
