import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { configureApp, shouldEnableSwagger } from './app-setup.js';
import { AppModule, ObserveInstrument } from './app.module.js';
import { API_PREFIX } from './common/constants/api.constants.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
    bodyParser: false,
  });

  app.enableShutdownHooks();
  configureApp(app);

  const configService = app.get(ConfigService);
  const nodeEnv = configService.get<string>('nodeEnv') ?? 'development';
  const swaggerEnabled = shouldEnableSwagger(nodeEnv);

  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('B2B Google Business Profile SaaS API')
      .setDescription(
        'Multi-tenant SaaS backend foundation for Google Business Profile management',
      )
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup(`${API_PREFIX}/docs`, app, document);
  }

  const port = configService.getOrThrow<number>('port');
  await app.listen(port, '0.0.0.0');

  Logger.log(
    swaggerEnabled
      ? `B2B API running on port ${port} (docs: /${API_PREFIX}/docs)`
      : `B2B API running on port ${port} (Swagger docs disabled in production)`,
    'Bootstrap',
  );
}

await bootstrap();
