import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsIn, IsOptional, IsUUID } from 'class-validator';

export const ANALYTICS_DAYS_OPTIONS = [
  '7',
  '30',
  '90',
  '365',
  'all',
  'custom',
] as const;

export const ANALYTICS_REPORT_TYPES = [
  'Business performance',
  'Review and reputation',
  'Google profile performance',
  'Posts activity',
  'Google Posts',
  'Media activity',
  'AI usage',
  'Combined business',
] as const;

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

export class AnalyticsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ enum: ANALYTICS_DAYS_OPTIONS })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn([...ANALYTICS_DAYS_OPTIONS])
  days?: (typeof ANALYTICS_DAYS_OPTIONS)[number];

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

  @ApiPropertyOptional({ enum: ANALYTICS_REPORT_TYPES })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn([...ANALYTICS_REPORT_TYPES])
  report?: (typeof ANALYTICS_REPORT_TYPES)[number];

  @ApiPropertyOptional({ enum: ['csv', 'pdf'] })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['csv', 'pdf'])
  format?: 'csv' | 'pdf';
}

export class AnalyticsInsightsDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ enum: ANALYTICS_DAYS_OPTIONS })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn([...ANALYTICS_DAYS_OPTIONS])
  days?: (typeof ANALYTICS_DAYS_OPTIONS)[number];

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
}
