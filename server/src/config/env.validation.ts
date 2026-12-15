import 'reflect-metadata';
import { plainToInstance, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  MinLength,
  ValidateIf,
  validateSync,
} from 'class-validator';

export class EnvironmentVariables {

  @IsOptional()
  @IsIn(['true', 'false'])
  GBP_AUTO_SYNC_ENABLED?: string;

  @IsOptional()
  @IsIn(['development', 'test', 'production', 'staging'])
  NODE_ENV: string = 'development';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3000;

  @IsString()
  @IsNotEmpty()
  @IsUrl({
    require_tld: false,
    require_protocol: true,
    protocols: ['http', 'https'],
  })
  FRONTEND_URL!: string;

  @IsOptional()
  @IsString()
  CORS_ORIGINS?: string;

  @IsString()
  @IsNotEmpty()
  DATABASE_URL!: string;

  @IsString()
  @MinLength(32, {
    message: 'JWT_ACCESS_SECRET must be at least 32 characters long',
  })
  JWT_ACCESS_SECRET!: string;

  @IsString()
  @MinLength(32, {
    message: 'JWT_REFRESH_SECRET must be at least 32 characters long',
  })
  JWT_REFRESH_SECRET!: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  JWT_ACCESS_EXPIRES_IN: string = '15m';

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  JWT_REFRESH_EXPIRES_IN: string = '7d';

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  REDIS_URL?: string;

  @ValidateIf((o: EnvironmentVariables) => !o.REDIS_URL)
  @IsString()
  @IsNotEmpty()
  REDIS_HOST?: string;

  @ValidateIf((o: EnvironmentVariables) => !o.REDIS_URL)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  REDIS_PORT?: number;

  @IsOptional()
  @IsString()
  REDIS_PASSWORD?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  REDIS_TLS?: string;

  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  GOOGLE_REDIRECT_URI?: string;

  @ValidateIf(
    (o: EnvironmentVariables) =>
      o.NODE_ENV === 'production' || Boolean(o.GOOGLE_TOKEN_ENCRYPTION_KEY),
  )
  @IsString()
  @IsNotEmpty({
    message:
      'GOOGLE_TOKEN_ENCRYPTION_KEY is required in production (min 32 characters)',
  })
  @MinLength(32, {
    message:
      'GOOGLE_TOKEN_ENCRYPTION_KEY must be at least 32 characters long when set',
  })
  GOOGLE_TOKEN_ENCRYPTION_KEY?: string;

  @IsOptional()
  @IsString()
  @MinLength(32, {
    message:
      'GOOGLE_TOKEN_ENCRYPTION_LEGACY_KEY must be at least 32 characters long when set',
  })
  GOOGLE_TOKEN_ENCRYPTION_LEGACY_KEY?: string;

  @IsOptional()
  @IsString()
  GEMINI_API_KEY?: string;

  @IsOptional()
  @IsString()
  GEMINI_MODEL?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(120000)
  GEMINI_TIMEOUT_MS?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  GEMINI_ANALYZE_MONTHLY_LIMIT?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  GEMINI_ANALYZE_ORG_RPM?: number;

  @IsOptional()
  @IsIn(['test'], {
    message: 'RAZORPAY_MODE must be "test" (live mode is disabled)',
  })
  RAZORPAY_MODE: string = 'test';

  @IsOptional()
  @IsString()
  RAZORPAY_KEY_ID?: string;

  @IsOptional()
  @IsString()
  RAZORPAY_KEY_SECRET?: string;

  @IsOptional()
  @IsString()
  RAZORPAY_WEBHOOK_SECRET?: string;

  @IsOptional()
  @IsString()
  OBSERVE_APP_KEY?: string;

  @IsOptional()
  @IsString()
  OBSERVE_APP_SECRET?: string;

  @IsOptional()
  @IsIn(['local', 'cloudinary', 's3', 'r2'])
  MEDIA_STORAGE_PROVIDER?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_CLOUD_NAME?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_API_KEY?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  LIVE_GBP_PUBLISH_ENABLED?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  LOCAL_MANUAL_GBP_PUBLISH_ENABLED?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_API_SECRET?: string;
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    const details = errors
      .map((err) => {
        const constraints = err.constraints
          ? Object.values(err.constraints).join(', ')
          : 'invalid value';
        return `${err.property}: ${constraints}`;
      })
      .join('; ');

    throw new Error(`Environment validation failed: ${details}`);
  }

  if (
    validatedConfig.JWT_ACCESS_SECRET === validatedConfig.JWT_REFRESH_SECRET
  ) {
    throw new Error(
      'Environment validation failed: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct',
    );
  }

  if (
    validatedConfig.NODE_ENV === 'production' &&
    (!validatedConfig.GOOGLE_TOKEN_ENCRYPTION_KEY ||
      validatedConfig.GOOGLE_TOKEN_ENCRYPTION_KEY ===
        validatedConfig.JWT_ACCESS_SECRET ||
      validatedConfig.GOOGLE_TOKEN_ENCRYPTION_KEY ===
        validatedConfig.JWT_REFRESH_SECRET)
  ) {
    throw new Error(
      'Environment validation failed: GOOGLE_TOKEN_ENCRYPTION_KEY must be configured in production and must be distinct from JWT_ACCESS_SECRET and JWT_REFRESH_SECRET',
    );
  }

  if (validatedConfig.REDIS_URL) {
    let parsedRedisUrl: URL;
    try {
      parsedRedisUrl = new URL(validatedConfig.REDIS_URL);
    } catch {
      throw new Error(
        'Environment validation failed: REDIS_URL must be a valid URL',
      );
    }
    if (
      (parsedRedisUrl.protocol !== 'redis:' &&
        parsedRedisUrl.protocol !== 'rediss:') ||
      !parsedRedisUrl.hostname
    ) {
      throw new Error(
        'Environment validation failed: REDIS_URL must use redis:// or rediss:// protocol with a valid host',
      );
    }
  }

  if (validatedConfig.CORS_ORIGINS) {
    const origins = validatedConfig.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const origin of origins) {
      if (origin === '*') {
        throw new Error(
          'Environment validation failed: CORS_ORIGINS cannot contain wildcard "*"',
        );
      }
      let parsedOrigin: URL;
      try {
        parsedOrigin = new URL(origin);
      } catch {
        throw new Error(
          `Environment validation failed: CORS_ORIGINS contains invalid URL "${origin}"`,
        );
      }
      if (
        parsedOrigin.protocol !== 'http:' &&
        parsedOrigin.protocol !== 'https:'
      ) {
        throw new Error(
          `Environment validation failed: CORS_ORIGINS entries must use http:// or https://`,
        );
      }
    }
  }

  const razorpayKeyId = validatedConfig.RAZORPAY_KEY_ID?.trim() ?? '';
  const razorpayKeySecret = validatedConfig.RAZORPAY_KEY_SECRET?.trim() ?? '';
  const razorpayWebhookSecret =
    validatedConfig.RAZORPAY_WEBHOOK_SECRET?.trim() ?? '';
  const anyRazorpayCredential = Boolean(
    razorpayKeyId || razorpayKeySecret || razorpayWebhookSecret,
  );

  if (anyRazorpayCredential) {
    if (!razorpayKeyId || !razorpayKeySecret || !razorpayWebhookSecret) {
      throw new Error(
        'Environment validation failed: When any Razorpay credential is set, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET must all be configured together',
      );
    }
    if (!razorpayKeyId.startsWith('rzp_test_')) {
      throw new Error(
        'Environment validation failed: RAZORPAY_KEY_ID must use Test Mode prefix (rzp_test_)',
      );
    }
  }

  const anyCloudinary = Boolean(
    validatedConfig.CLOUDINARY_CLOUD_NAME?.trim() ||
      validatedConfig.CLOUDINARY_API_KEY?.trim() ||
      validatedConfig.CLOUDINARY_API_SECRET?.trim(),
  );
  if (
    validatedConfig.MEDIA_STORAGE_PROVIDER === 'cloudinary' ||
    anyCloudinary
  ) {
    if (
      !validatedConfig.CLOUDINARY_CLOUD_NAME?.trim() ||
      !validatedConfig.CLOUDINARY_API_KEY?.trim() ||
      !validatedConfig.CLOUDINARY_API_SECRET?.trim()
    ) {
      throw new Error(
        'Environment validation failed: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET must all be configured together',
      );
    }
  }

  return validatedConfig;
}
