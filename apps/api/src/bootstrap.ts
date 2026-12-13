import 'reflect-metadata';
import { INestApplication, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { env } from './config/env.js';

// Money and counters are bigint; JSON carries them as strings (see docs/api.md).
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) {
  return this.toString();
};

export async function createApp(): Promise<INestApplication> {
  const e = env();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: e.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'] });
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { limit: '64kb', extended: false });
  const origins = (e.CORS_ORIGINS ?? e.APP_URL).split(',').map((s) => s.trim());
  app.enableCors({ origin: origins, credentials: true, allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'If-Match', 'X-Organization-Id', 'X-Request-Id', 'X-VYRA-CSRF'], exposedHeaders: ['X-Request-Id', 'Retry-After'] });
  // Tracking redirects and network postbacks live at the root of the tracking domain.
  app.setGlobalPrefix('api/v1', { exclude: [{ path: 't/:token', method: RequestMethod.GET }, { path: 'postback/:key', method: RequestMethod.ALL }] });
  app.enableShutdownHooks();

  if (e.NODE_ENV !== 'production') {
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('VYRA API').setVersion('1').addBearerAuth().build());
    SwaggerModule.setup('api/docs', app, doc, { jsonDocumentUrl: 'api/docs-json' });
  }
  return app;
}
