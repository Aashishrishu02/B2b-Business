import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BRAND_TONES, type BrandTone } from '../../ai/ai.types.js';
import { ReplyMode } from '../../generated/prisma/enums.js';

export class UpdateOrganizationAutomationDto {
  @ApiPropertyOptional({ enum: ReplyMode })
  @IsOptional()
  @IsEnum(ReplyMode)
  replyMode?: ReplyMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoPilotEnabled?: boolean;

  @ApiPropertyOptional({ minimum: 4, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(4)
  @Max(5)
  minAutoPublishRating?: number;

  @ApiPropertyOptional({ minimum: 4, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(4)
  @Max(5)
  maxAutoPublishRating?: number;

  @ApiPropertyOptional({ enum: BRAND_TONES })
  @IsOptional()
  @IsIn([...BRAND_TONES])
  defaultTone?: BrandTone;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  matchReviewerLanguage?: boolean;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  customInstructions?: string | null;

  @ApiPropertyOptional({
    description: 'Optimistic concurrency policy version check',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedPolicyVersion?: number;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class UpdateLocationAutomationDto extends UpdateOrganizationAutomationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  useOrganizationDefaults?: boolean;
}

export class AutomationConsentDto {
  @ApiProperty({
    description: 'Explicit confirmation required to grant auto-publish consent',
  })
  @IsBoolean()
  confirmed!: boolean;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class EmergencyStopDto {
  @ApiProperty()
  @IsBoolean()
  active!: boolean;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
