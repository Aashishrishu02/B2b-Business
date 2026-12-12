import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { BRAND_TONES, type BrandTone } from '../../ai/ai.types.js';
import { ReviewStatus, Sentiment } from '../../generated/prisma/enums.js';

export class ListApprovalQueueDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  starRating?: number;

  @ApiPropertyOptional({ enum: ['LOW', 'MEDIUM', 'HIGH'] })
  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH'])
  riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH';

  @ApiPropertyOptional({ enum: Sentiment })
  @IsOptional()
  @IsEnum(Sentiment)
  sentiment?: Sentiment;

  @ApiPropertyOptional({ enum: ReviewStatus })
  @IsOptional()
  @IsEnum(ReviewStatus)
  status?: ReviewStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  assignedReviewerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  autoPublishEligible?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class ApproveReplyDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedReviewRevision!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  expectedAutomationVersion!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  expectedDraftVersion!: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  approvalNotes?: string;
}

export class EditAndApproveReplyDto extends ApproveReplyDto {
  @ApiProperty({ maxLength: 2000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  replyText!: string;
}

export class RejectReplyDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  expectedDraftVersion!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedReviewRevision!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  expectedAutomationVersion!: number;

  @ApiProperty({ maxLength: 500 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class RegenerateQueueDraftDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  expectedDraftVersion!: number;
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedReviewRevision!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  expectedAutomationVersion!: number;

  @ApiPropertyOptional({ enum: BRAND_TONES })
  @IsOptional()
  @IsIn([...BRAND_TONES])
  tone?: BrandTone;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  regenerateReason?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  idempotencyKey?: string;
}

export class AssignReviewerDto {
  @ApiPropertyOptional({ enum: ['USER', 'PLATFORM_ADMIN'] })
  @IsOptional()
  @IsIn(['USER', 'PLATFORM_ADMIN'])
  assigneeKind?: 'USER' | 'PLATFORM_ADMIN' | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedAutomationVersion?: number;
}

export class BulkApproveItemDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  expectedDraftVersion!: number;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  reviewId!: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedReviewRevision!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  expectedAutomationVersion!: number;
}

export class BulkApproveDto {
  @ApiProperty({ description: 'Explicit confirmation required for bulk approval' })
  @IsBoolean()
  confirmed!: boolean;

  @ApiProperty({ type: [BulkApproveItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(25)
  @ValidateNested({ each: true })
  @Type(() => BulkApproveItemDto)
  items!: BulkApproveItemDto[];

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  approvalNotes?: string;
}
