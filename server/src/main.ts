import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { configureApp } from './app-setup.js';
import { AppModule, ObserveInstrument } from './app.module.js';
import { API_PREFIX } from './common/constants/api.constants.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });

  configureApp(app);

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

  const configService = app.get(ConfigService);
  const port = configService.getOrThrow<number>('port');
  await app.listen(port, '0.0.0.0');

  Logger.log(
    `B2B API running on port ${port} (docs: /${API_PREFIX}/docs)`,
    'Bootstrap',
  );
}

await bootstrap();
