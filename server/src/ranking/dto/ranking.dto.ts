import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  RankingCheckFrequency,
  RankingDeviceType,
  RankingTaskStatus,
} from '../../generated/prisma/enums.js';

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

export class CreateRankingProjectDto {
  @ApiProperty({ example: 'Austin Flagship Local SEO' })
  @IsString()
  @MinLength(2)
  @MaxLength(140)
  projectName!: string;

  @ApiProperty({ example: 'Restaurant' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  businessType!: string;

  @ApiProperty({ example: 'alphabistro.com' })
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  @Matches(/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?(\/.*)?$|^https?:\/\/.+$/i, {
    message: 'websiteDomain must be a valid domain or URL',
  })
  websiteDomain!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @ApiPropertyOptional({ default: 'google.com' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(64)
  googleRegion?: string;

  @ApiPropertyOptional({ default: 'en' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(12)
  languageCode?: string;

  @ApiPropertyOptional({ default: 'us' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(8)
  countryCode?: string;

  @ApiPropertyOptional({ enum: RankingDeviceType, default: RankingDeviceType.MOBILE })
  @IsOptional()
  @IsEnum(RankingDeviceType)
  deviceType?: RankingDeviceType;

  @ApiProperty({ example: 'Austin, Texas, United States' })
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  searchLocation!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiPropertyOptional({
    enum: RankingCheckFrequency,
    default: RankingCheckFrequency.MANUAL,
  })
  @IsOptional()
  @IsEnum(RankingCheckFrequency)
  checkFrequency?: RankingCheckFrequency;

  @ApiPropertyOptional({ default: 'UTC' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(140, { each: true })
  keywords?: string[];
}

export class UpdateRankingProjectDto {
  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(140)
  projectName?: string;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  businessType?: string;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  websiteDomain?: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(64)
  googleRegion?: string;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(12)
  languageCode?: string;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(8)
  countryCode?: string;

  @ApiPropertyOptional({ enum: RankingDeviceType })
  @IsOptional()
  @IsEnum(RankingDeviceType)
  deviceType?: RankingDeviceType;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  searchLocation?: string;

  @ApiPropertyOptional({ enum: RankingCheckFrequency })
  @IsOptional()
  @IsEnum(RankingCheckFrequency)
  checkFrequency?: RankingCheckFrequency;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isActive?: boolean;
}

export class AddRankingKeywordsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(140, { each: true })
  keywords!: string[];
}

export class ListRankingProjectsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ enum: RankingDeviceType })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsEnum(RankingDeviceType)
  deviceType?: RankingDeviceType;

  @ApiPropertyOptional({ enum: RankingCheckFrequency })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsEnum(RankingCheckFrequency)
  checkFrequency?: RankingCheckFrequency;

  @ApiPropertyOptional({ enum: RankingTaskStatus })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsEnum(RankingTaskStatus)
  status?: RankingTaskStatus;

  @ApiPropertyOptional({ maxLength: 120 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  page?: number;

  @ApiPropertyOptional({ default: 10, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class RankingProjectDetailQueryDto {
  @ApiPropertyOptional({ enum: ['7d', '30d', '90d'], default: '30d' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['7d', '30d', '90d'])
  days?: '7d' | '30d' | '90d';
}
