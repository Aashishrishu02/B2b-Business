import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  ReportRunStatus,
  ReportScheduleFrequency,
  ReportType,
} from '../../generated/prisma/enums.js';

export const REPORT_DATE_PRESETS = ['7d', '28d', '30d', '90d', 'custom'] as const;
export type ReportDatePreset = (typeof REPORT_DATE_PRESETS)[number];

export const REPORT_CATEGORIES = [
  'executive',
  'gbp',
  'reputation',
  'acquisition',
  'search',
] as const;

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

export class CreateReportDto {
  @ApiProperty({ example: 'Monthly Multi-Channel Executive Report' })
  @IsString()
  @MinLength(2)
  @MaxLength(140)
  title!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: REPORT_CATEGORIES, default: 'executive' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(REPORT_CATEGORIES)
  category?: string;

  @ApiProperty({ enum: ReportType })
  @IsEnum(ReportType)
  reportType!: ReportType;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @ApiPropertyOptional({ enum: REPORT_DATE_PRESETS, default: '30d' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(REPORT_DATE_PRESETS)
  datePreset?: ReportDatePreset;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({
    enum: ReportScheduleFrequency,
    default: ReportScheduleFrequency.NONE,
  })
  @IsOptional()
  @IsEnum(ReportScheduleFrequency)
  scheduleFrequency?: ReportScheduleFrequency;

  @ApiPropertyOptional({ example: 'America/New_York', default: 'UTC' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 6 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(6)
  scheduleDayOfWeek?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 28 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  scheduleDayOfMonth?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 23, default: 8 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  scheduleHourUtc?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 59, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(59)
  scheduleMinuteUtc?: number;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString()
  runOnceAt?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  generateImmediately?: boolean;
}

export class UpdateReportDto {
  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(140)
  title?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({ enum: REPORT_CATEGORIES })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(REPORT_CATEGORIES)
  category?: string;

  @ApiPropertyOptional({ enum: ReportType })
  @IsOptional()
  @IsEnum(ReportType)
  reportType?: ReportType;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @ApiPropertyOptional({ enum: REPORT_DATE_PRESETS })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(REPORT_DATE_PRESETS)
  datePreset?: ReportDatePreset;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString()
  from?: string | null;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString()
  to?: string | null;

  @ApiPropertyOptional({ enum: ReportScheduleFrequency })
  @IsOptional()
  @IsEnum(ReportScheduleFrequency)
  scheduleFrequency?: ReportScheduleFrequency;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 6, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(6)
  scheduleDayOfWeek?: number | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 28, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  scheduleDayOfMonth?: number | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 23 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  scheduleHourUtc?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 59 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(59)
  scheduleMinuteUtc?: number;

  @ApiPropertyOptional({ nullable: true })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString()
  runOnceAt?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isActive?: boolean;
}

export class ListReportsQueryDto {
  @ApiPropertyOptional({ enum: ReportType })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsEnum(ReportType)
  reportType?: ReportType;

  @ApiPropertyOptional({ enum: REPORT_CATEGORIES })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(REPORT_CATEGORIES)
  category?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ enum: ReportRunStatus })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsEnum(ReportRunStatus)
  status?: ReportRunStatus;

  @ApiPropertyOptional({ enum: ReportScheduleFrequency })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsEnum(ReportScheduleFrequency)
  scheduleFrequency?: ReportScheduleFrequency;

  @ApiPropertyOptional({ maxLength: 120 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class KeywordsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ example: '2026-12' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(7)
  monthYear?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ default: 100, minimum: 1, maximum: 250 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(250)
  limit?: number;
}

export class ExportReportQueryDto {
  @ApiProperty({ enum: ['pdf', 'csv'] })
  @IsIn(['pdf', 'csv'])
  format!: 'pdf' | 'csv';

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  runId?: string;
}
