import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const STUDIO_MEDIA_CATEGORIES = [
  'Work',
  'Exterior',
  'Interior',
  'Team',
  'Additional',
  'Cover',
  'Profile',
  'Logo',
  'Cover Photo',
  'Products',
  'Services',
  'Food and Drink',
  'Promotional Graphics',
  'Festival Banners',
  'AI Generated',
  'Other',
] as const;

export const PRIMARY_STUDIO_MEDIA_CATEGORIES = [
  'Work',
  'Exterior',
  'Interior',
  'Team',
  'Additional',
  'Cover',
  'Profile',
  'Logo',
] as const;

export const STUDIO_POST_TYPES = ['UPDATE', 'OFFER', 'EVENT'] as const;
export const STUDIO_CTA_TYPES = [
  'NONE',
  'BOOK',
  'ORDER',
  'SHOP',
  'LEARN_MORE',
  'SIGN_UP',
  'CALL',
] as const;
export const STUDIO_POST_ACTIONS = [
  'duplicate',
  'submit',
  'approve',
  'reject',
  'schedule',
  'publish',
  'reconcile',
  'cancel',
] as const;
export const STUDIO_AUTO_MODES = ['MANUAL', 'APPROVAL', 'AUTO_PILOT'] as const;
export const STUDIO_DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

export class PostAiMetadataDto {
  @ApiPropertyOptional({ maxLength: 1500 })
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  caption?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(1500, { each: true })
  alternatives?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(['BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL'], {
    each: true,
  })
  ctaSuggestions?: string[];
}

export class CreatePostDto {
  @ApiProperty({ enum: STUDIO_POST_TYPES })
  @IsIn([...STUDIO_POST_TYPES])
  type!: (typeof STUDIO_POST_TYPES)[number];

  @ApiProperty({ maxLength: 1500 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1500)
  caption!: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  language?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tone?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  objective?: string;

  @ApiPropertyOptional({ enum: STUDIO_CTA_TYPES })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn([...STUDIO_CTA_TYPES])
  cta?: (typeof STUDIO_CTA_TYPES)[number];

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  ctaUrl?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  startsAt?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  endsAt?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  coupon?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  couponCode?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  terms?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  termsConditions?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  redemptionUrl?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  redeemOnlineUrl?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  instructions?: string;

  @ApiPropertyOptional({ maxLength: 2048 })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  image?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  assetId?: string | null;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  scheduledAt?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ type: PostAiMetadataDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PostAiMetadataDto)
  ai?: PostAiMetadataDto;
}

export class UpdatePostDto extends CreatePostDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  confirmed?: boolean;
}

export class DeletePostQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  confirmed?: boolean;
}

export class DeletePostBodyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  confirmed?: boolean;
}

export class PostActionDto {
  @ApiProperty({ enum: STUDIO_POST_ACTIONS })
  @IsIn([...STUDIO_POST_ACTIONS])
  action!: (typeof STUDIO_POST_ACTIONS)[number];

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  scheduledAt?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  confirmed?: boolean;
}

export class SaveBrandProfileDto {
  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ maxLength: 2048 })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  logo?: string;

  @ApiPropertyOptional({ maxLength: 32 })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  primaryColor?: string;

  @ApiPropertyOptional({ maxLength: 32 })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  secondaryColor?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  services?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  products?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  targetAudience?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  language?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tone?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  website?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  contact?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  logoAssetId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  coverAssetId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  templateAssetIds?: string[];
}

export class SavePostAutoSettingsDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiProperty({ enum: STUDIO_AUTO_MODES })
  @IsIn([...STUDIO_AUTO_MODES])
  mode!: (typeof STUDIO_AUTO_MODES)[number];

  @ApiProperty({ minimum: 1, maximum: 7 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(7)
  postsPerWeek!: number;

  @ApiProperty({ type: [String], enum: STUDIO_DAYS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsIn([...STUDIO_DAYS], { each: true })
  days!: string[];

  @ApiProperty({ example: '10:00' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Time must be in HH:mm 24-hour format',
  })
  time!: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(100, { each: true })
  categories!: string[];

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  language?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  generateImages?: boolean;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  instructions?: string;
}

export class GeneratePostAiTextDto {
  @ApiProperty({ maxLength: 120 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  action!: string;

  @ApiPropertyOptional({ enum: STUDIO_POST_TYPES })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn([...STUDIO_POST_TYPES])
  type?: (typeof STUDIO_POST_TYPES)[number];

  @ApiPropertyOptional({ maxLength: 1500 })
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  caption?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  language?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tone?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  objective?: string;

  @ApiPropertyOptional({ enum: STUDIO_CTA_TYPES })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn([...STUDIO_CTA_TYPES])
  cta?: (typeof STUDIO_CTA_TYPES)[number];

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  ctaUrl?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  startsAt?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  endsAt?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  coupon?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  couponCode?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  terms?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  termsConditions?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  redemptionUrl?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  redeemOnlineUrl?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  instructions?: string;

  @ApiPropertyOptional({ maxLength: 2048 })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  image?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  assetId?: string | null;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  scheduledAt?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ type: PostAiMetadataDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PostAiMetadataDto)
  ai?: PostAiMetadataDto;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

export class UploadStudioAssetDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  filename?: string;

  @ApiPropertyOptional({ maxLength: 12000000 })
  @IsOptional()
  @IsString()
  @MaxLength(12_000_000)
  base64?: string;

  @ApiPropertyOptional({ enum: STUDIO_MEDIA_CATEGORIES })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn([...STUDIO_MEDIA_CATEGORIES])
  category?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  demo?: boolean;
}

export class ListMediaQueryDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ enum: ['UPLOAD', 'AI', 'DEMO', 'GOOGLE'] })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(['UPLOAD', 'AI', 'DEMO', 'GOOGLE'])
  source?: string;

  @ApiPropertyOptional({ enum: STUDIO_MEDIA_CATEGORIES })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn([...STUDIO_MEDIA_CATEGORIES])
  category?: string;

  @ApiPropertyOptional({ enum: ['PHOTO', 'VIDEO'] })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(['PHOTO', 'VIDEO'])
  mediaType?: 'PHOTO' | 'VIDEO';

  @ApiPropertyOptional({ enum: ['date', 'oldest', 'name', 'size'] })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(['date', 'oldest', 'name', 'size'])
  sort?: 'date' | 'oldest' | 'name' | 'size';

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class UpdateMediaDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  filename?: string;

  @ApiPropertyOptional({ enum: STUDIO_MEDIA_CATEGORIES })
  @IsOptional()
  @IsIn([...STUDIO_MEDIA_CATEGORIES])
  category?: string;
}

export class MediaActionDto {
  @ApiProperty({ enum: ['submit', 'approve', 'reject'] })
  @IsIn(['submit', 'approve', 'reject'])
  action!: 'submit' | 'approve' | 'reject';
}

export class PublishMediaDto {
  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  googleCategory?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  confirmed?: boolean;
}

export class DeleteGoogleMediaDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  confirmed?: boolean;
}

export class GenerateMediaAiDto {
  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  prompt?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  preset?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  style?: string;

  @ApiPropertyOptional({ enum: ['Square', 'Landscape', 'Portrait'] })
  @IsOptional()
  @IsIn(['Square', 'Landscape', 'Portrait'])
  ratio?: 'Square' | 'Landscape' | 'Portrait';

  @ApiPropertyOptional({ type: SaveBrandProfileDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SaveBrandProfileDto)
  brand?: SaveBrandProfileDto;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}
