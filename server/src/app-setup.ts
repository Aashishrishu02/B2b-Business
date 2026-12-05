import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { API_PREFIX } from './common/constants/api.constants.js';

export function configureApp(app: INestApplication): void {
  const configService = app.get(ConfigService);
  const frontendUrl = configService
    .getOrThrow<string>('frontendUrl')
    .replace(/\/+$/, '');

  const httpAdapter = app.getHttpAdapter();
  const instance = httpAdapter.getInstance() as {
    disable?: (setting: string) => void;
  };
  if (typeof instance?.disable === 'function') {
    instance.disable('x-powered-by');
  }

  app.enableShutdownHooks();
  app.setGlobalPrefix(API_PREFIX);

  app.enableCors({
    origin: frontendUrl,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Organization-Id',
      'X-Request-Id',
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
