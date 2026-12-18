import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BRAND_TONES, type BrandTone } from '../ai.types.js';

export class AnalyzeReviewDto {
  @ApiPropertyOptional({ enum: BRAND_TONES, default: 'PROFESSIONAL' })
  @IsOptional()
  @IsIn([...BRAND_TONES])
  tone?: BrandTone;

  @ApiPropertyOptional({
    maxLength: 400,
    description: 'Optional organization brand voice guidance',
  })
  @IsOptional()
  @IsString()
  @MaxLength(400)
  brandVoice?: string;
}

export class GenerateDraftDto extends AnalyzeReviewDto {
  @ApiPropertyOptional({
    maxLength: 250,
    description: 'Optional instruction when regenerating an existing draft',
  })
  @IsOptional()
  @IsString()
  @MaxLength(250)
  regenerateReason?: string;

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Optional optimistic locking draftVersion check',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedDraftVersion?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Optional UUIDv4 idempotency key to prevent duplicate quota consumption',
  })
  @IsOptional()
  @IsUUID('4')
  idempotencyKey?: string;
}

export class SaveReviewDraftDto {
  @ApiProperty({ maxLength: 4096 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  draft!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  submitForApproval?: boolean;

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Optimistic locking draftVersion check',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedDraftVersion?: number;
}

export class BatchGenerateDraftsDto extends AnalyzeReviewDto {
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  unansweredOnly?: boolean = true;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  onlyWithoutDraft?: boolean = true;

  @ApiPropertyOptional({ default: 10, minimum: 1, maximum: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(25)
  limit?: number = 10;
}
