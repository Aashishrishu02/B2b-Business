import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export const NOTIFICATION_CATEGORIES = [
  'REVIEWS',
  'AI',
  'AUTOMATION',
  'POSTS',
  'MEDIA',
  'GOOGLE',
  'TEAM',
  'SECURITY',
  'REPORTS',
  'ANALYTICS',
  'SYSTEM',
] as const;

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

export class QueryNotificationsDto {
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 100000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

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

  @ApiPropertyOptional({ enum: NOTIFICATION_CATEGORIES })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn([...NOTIFICATION_CATEGORIES])
  category?: string;

  @ApiPropertyOptional({ enum: ['all', 'unread', 'important'] })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['all', 'unread', 'important'])
  filter?: 'all' | 'unread' | 'important';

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

export class UpdateNotificationPreferencesDto {
  @ApiProperty()
  @IsBoolean()
  inApp!: boolean;

  @ApiProperty()
  @IsBoolean()
  email!: boolean;

  @ApiProperty()
  @IsBoolean()
  importantOnly!: boolean;

  @ApiProperty({ type: [String], enum: NOTIFICATION_CATEGORIES })
  @IsArray()
  @ArrayMaxSize(20)
  @IsIn([...NOTIFICATION_CATEGORIES], { each: true })
  categories!: string[];

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  mutedBusinessIds!: string[];

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  mutedLocationIds!: string[];
}

export class UpdateNotificationPoliciesDto {
  @ApiProperty({ minimum: 1, maximum: 10000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  unansweredThreshold!: number;

  @ApiProperty({ minimum: 0.1, maximum: 5 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.1)
  @Max(5)
  ratingDrop!: number;
}

export class UpdateNotificationStateDto {
  @ApiProperty({ enum: ['read', 'unread', 'archive'] })
  @IsIn(['read', 'unread', 'archive'])
  action!: 'read' | 'unread' | 'archive';
}
