import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registryOpenApi } from './modules/registry/registry-openapi.js';
import { loadEnvFile } from 'node:process';
import { ValidationPipe } from '@nestjs/common';
import { RegistryErrorFilter } from './modules/registry/registry-error.filter.js';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

if (existsSync('.env')) loadEnvFile('.env');
const swaggerAssets = fileURLToPath(new URL('./swagger-ui/', import.meta.url));

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({
    origin: (process.env.WEB_ORIGIN ?? 'http://localhost:3000').split(','),
    exposedHeaders: ['Location', 'Content-Disposition'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new RegistryErrorFilter());
  app.enableShutdownHooks();
  const config = new DocumentBuilder()
    .setTitle('Exajun API')
    .setDescription(
      'Robot management API. Only implemented operations are listed.',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'database session token' },
      'session',
    )
    .build();
  SwaggerModule.setup(
    'docs',
    app,
    () => registryOpenApi(SwaggerModule.createDocument(app, config)),
    {
      jsonDocumentUrl: 'docs-json',
      customSwaggerUiPath: existsSync(swaggerAssets) ? swaggerAssets : undefined,
    },
  );
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
