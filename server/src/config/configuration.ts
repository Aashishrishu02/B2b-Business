export interface AppConfiguration {
  nodeEnv: string;
  port: number;
  frontendUrl: string;
  corsOrigins: string[];
  allowPublicRegistration: boolean;
  database: {
    url: string;
  };
  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessExpiresIn: string;
    refreshExpiresIn: string;
  };
  redis: {
    url?: string;
    host: string;
    port: number;
    password?: string;
    tls: boolean;
  };
  google: {
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
    tokenEncryptionKey?: string;
    tokenEncryptionLegacyKey?: string;
    superAdminEmails: string[];
    superAdminSubjects: string[];
  };
  gemini: {
    apiKey?: string;
    model: string;
    timeoutMs: number;
    analyzeMonthlyLimit: number;
    analyzeOrgRpm: number;
  };
  razorpay: {
    mode: string;
    keyId?: string;
    keySecret?: string;
    webhookSecret?: string;
  };
  meta: {
    appId?: string;
    appSecret?: string;
    redirectUri?: string;
    graphApiVersion: string;
  };
}

export default (): AppConfiguration => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 3000),
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:3001',
  corsOrigins: (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  allowPublicRegistration: process.env.ALLOW_PUBLIC_REGISTRATION === 'true',
  database: {
    url: process.env.DATABASE_URL ?? '',
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET ?? '',
    refreshSecret: process.env.JWT_REFRESH_SECRET ?? '',
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  },
  redis: {
    url: process.env.REDIS_URL || undefined,
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.REDIS_PORT ?? 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    tls: process.env.REDIS_TLS === 'true',
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || undefined,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || undefined,
    redirectUri: process.env.GOOGLE_REDIRECT_URI || undefined,
    tokenEncryptionKey: process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || undefined,
    tokenEncryptionLegacyKey:
      process.env.GOOGLE_TOKEN_ENCRYPTION_LEGACY_KEY || undefined,
    superAdminEmails: [
      ...(process.env.SUPER_ADMIN_GOOGLE_EMAILS ?? '').split(','),
      process.env.SUPER_ADMIN_GOOGLE_EMAIL ?? '',
    ]
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
    superAdminSubjects: [
      ...(process.env.SUPER_ADMIN_GOOGLE_SUBJECTS ?? '').split(','),
      process.env.SUPER_ADMIN_GOOGLE_SUB ?? '',
    ]
      .map((sub) => sub.trim())
      .filter(Boolean),
  },
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || undefined,
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS ?? 20000),
    analyzeMonthlyLimit: Number(process.env.GEMINI_ANALYZE_MONTHLY_LIMIT ?? 500),
    analyzeOrgRpm: Number(process.env.GEMINI_ANALYZE_ORG_RPM ?? 20),
  },
  razorpay: {
    mode: (process.env.RAZORPAY_MODE ?? 'test').trim().toLowerCase(),
    keyId: process.env.RAZORPAY_KEY_ID?.trim() || undefined,
    keySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || undefined,
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || undefined,
  },
  meta: {
    appId: process.env.META_APP_ID?.trim() || undefined,
    appSecret: process.env.META_APP_SECRET?.trim() || undefined,
    redirectUri: process.env.META_REDIRECT_URI?.trim() || undefined,
    graphApiVersion: process.env.META_GRAPH_API_VERSION?.trim() || 'v22.0',
  },
});
