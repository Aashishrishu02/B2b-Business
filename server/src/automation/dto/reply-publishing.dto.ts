import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ApprovalSource,
  PublishAttemptStatus,
} from '../../generated/prisma/enums.js';

export class RequestPublishDto {
  @ApiProperty({
    description: 'Explicit confirmation required before queueing Google reply',
  })
  @IsBoolean()
  confirmed!: boolean;

  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedReviewRevision!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  expectedDraftVersion!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  expectedAutomationVersion!: number;
}

export class DirectPublishReplyDto {
  @ApiProperty({
    description: 'Explicit confirmation required before publishing a reply to Google',
  })
  @IsBoolean()
  confirmed!: boolean;

  @ApiPropertyOptional({ maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  replyText?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedReviewRevision?: number;
}

export class ToggleLivePublishingDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class TogglePublishingControlDto {
  @ApiProperty({
    enum: ['reviewReplies', 'posts', 'media', 'scheduledPosts', 'postAutoPilot'],
  })
  @IsString()
  feature!:
    | 'reviewReplies'
    | 'posts'
    | 'media'
    | 'scheduledPosts'
    | 'postAutoPilot';

  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class ListPublishingHistoryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ enum: ApprovalSource })
  @IsOptional()
  @IsEnum(ApprovalSource)
  approvalSource?: ApprovalSource;

  @ApiPropertyOptional({ enum: PublishAttemptStatus })
  @IsOptional()
  @IsEnum(PublishAttemptStatus)
  status?: PublishAttemptStatus;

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
