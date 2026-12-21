import {
  ForbiddenException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import helmet from 'helmet';
import { API_PREFIX } from './common/constants/api.constants.js';

export function buildAllowedCorsOrigins(
  frontendUrl: string,
  extraOrigins: string[] = [],
): Set<string> {
  const allowed = new Set<string>();
  const normalizedFrontend = frontendUrl.trim().replace(/\/+$/, '');
  if (normalizedFrontend && normalizedFrontend !== '*') {
    allowed.add(normalizedFrontend);
  }
  for (const origin of extraOrigins) {
    const normalized = origin.trim().replace(/\/+$/, '');
    if (normalized && normalized !== '*') {
      allowed.add(normalized);
    }
  }
  return allowed;
}

export function shouldEnableSwagger(nodeEnv?: string): boolean {
  return (nodeEnv ?? 'development').toLowerCase() !== 'production';
}

export function configureApp(app: INestApplication): void {
  const configService = app.get(ConfigService);
  const nodeEnv = configService.get<string>('nodeEnv') ?? 'development';
  const frontendUrl = configService
    .getOrThrow<string>('frontendUrl')
    .replace(/\/+$/, '');
  const extraCorsOrigins =
    configService.get<string[]>('corsOrigins') ?? [];
  const allowedOrigins = buildAllowedCorsOrigins(
    frontendUrl,
    extraCorsOrigins,
  );

  const httpAdapter = app.getHttpAdapter();
  const instance = httpAdapter.getInstance() as {
    disable?: (setting: string) => void;
    set?: (setting: string, value: unknown) => void;
  };
  if (typeof instance?.disable === 'function') {
    instance.disable('x-powered-by');
  }
  if (typeof instance?.set === 'function') {
    // Trust the immediate reverse proxy hop (Render / load balancer) so req.ip reflects the client IP
    instance.set('trust proxy', 1);
  }

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      ...(nodeEnv === 'production' ? {} : { contentSecurityPolicy: false }),
    }),
  );

  app.enableShutdownHooks();
  app.setGlobalPrefix(API_PREFIX);

  const webhookPath = `/${API_PREFIX}/billing/webhooks/razorpay`;
  const webhookRawParser = express.raw({
    type: '*/*',
    limit: '100kb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  });
  const jsonParser = express.json({limit: '8mb'});
  const urlencodedParser = express.urlencoded({ extended: true });

  app.use((req: Request, res: Response, next: NextFunction) => {
    const rawPath = (req.originalUrl ?? req.url ?? '').split('?')[0];
    const requestPath = rawPath.replace(/\/+$/, '');
    if (req.method === 'POST' && requestPath === webhookPath) {
      webhookRawParser(req, res, next);
      return;
    }
    jsonParser(req, res, (jsonErr) => {
      if (jsonErr) {
        next(jsonErr);
        return;
      }
      urlencodedParser(req, res, next);
    });
  });

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      const normalizedOrigin = origin.trim().replace(/\/+$/, '');
      if (allowedOrigins.has(normalizedOrigin)) {
        callback(null, true);
        return;
      }
      callback(new ForbiddenException('Origin not allowed by CORS'), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Organization-Id',
      'X-Request-Id',
      'Idempotency-Key',
    ],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );
}
