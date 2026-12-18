import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const GSC_DATE_PRESETS = ['7d', '28d', '90d', 'custom'] as const;
export type GscDatePreset = (typeof GSC_DATE_PRESETS)[number];

export const GSC_SEARCH_TYPES = [
  'web',
  'image',
  'video',
  'news',
  'discover',
  'googleNews',
] as const;
export type GscSearchType = (typeof GSC_SEARCH_TYPES)[number];

export const GSC_DIMENSIONS = [
  'query',
  'page',
  'country',
  'device',
  'date',
] as const;
export type GscDimension = (typeof GSC_DIMENSIONS)[number];

export const GSC_SORT_FIELDS = [
  'clicks',
  'impressions',
  'ctr',
  'position',
  'key',
] as const;
export type GscSortField = (typeof GSC_SORT_FIELDS)[number];

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

export class SearchConsoleConnectQueryDto {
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

export class SearchConsoleDiscoverQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  connectionId?: string;
}

export class SearchConsoleListPropertiesQueryDto {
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

export class SearchConsoleMapPropertyDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  connectionId!: string;

  @ApiProperty({ example: 'sc-domain:example.com' })
  @IsString()
  @MaxLength(320)
  @Matches(/^(sc-domain:[a-z0-9.-]+|https?:\/\/[^\s]+)$/i, {
    message:
      'siteUrl must be a valid Search Console sc-domain:<domain> or https://<url> property',
  })
  siteUrl!: string;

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

export class SearchConsoleUpdatePropertyMappingDto {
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

export class SearchConsoleOverviewQueryDto {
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

  @ApiPropertyOptional({ enum: GSC_DATE_PRESETS, default: '28d' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(GSC_DATE_PRESETS)
  days?: GscDatePreset;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-28' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: GSC_SEARCH_TYPES, default: 'web' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(GSC_SEARCH_TYPES)
  searchType?: GscSearchType;

  @ApiPropertyOptional({ enum: ['true', 'false', '1', '0'] })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  includeFreshData?: string;

  @ApiPropertyOptional({ maxLength: 160 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(160)
  queryFilter?: string;

  @ApiPropertyOptional({ maxLength: 240 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(240)
  pageFilter?: string;

  @ApiPropertyOptional({ maxLength: 16 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(16)
  countryFilter?: string;

  @ApiPropertyOptional({ enum: ['DESKTOP', 'MOBILE', 'TABLET'] })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['DESKTOP', 'MOBILE', 'TABLET'])
  deviceFilter?: 'DESKTOP' | 'MOBILE' | 'TABLET';

  @ApiPropertyOptional({ enum: ['true', 'false', '1', '0'] })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['true', 'false', '1', '0'])
  refresh?: string;
}

export class SearchConsoleDimensionQueryDto extends SearchConsoleOverviewQueryDto {
  @ApiProperty({ enum: GSC_DIMENSIONS, default: 'query' })
  @IsIn(GSC_DIMENSIONS)
  dimension!: GscDimension;

  @ApiPropertyOptional({ maxLength: 160 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(160)
  search?: string;

  @ApiPropertyOptional({ enum: GSC_SORT_FIELDS, default: 'clicks' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(GSC_SORT_FIELDS)
  sortBy?: GscSortField;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDir?: 'asc' | 'desc';

  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  page?: number;

  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 250 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(250)
  limit?: number;
}
