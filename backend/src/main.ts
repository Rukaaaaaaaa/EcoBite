import './env.js';

import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { appConfig } from './config/app.config.js';

const app = configureApp(await NestFactory.create(AppModule));
const config = appConfig();

if (!config.isProduction) {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle('EcoBite API').setVersion('0.1').addBearerAuth().build(),
  );
  SwaggerModule.setup('api/docs', app, document);
}

await app.listen(config.port);
console.log(`EcoBite API on http://localhost:${config.port}/api  ·  docs: http://localhost:${config.port}/api/docs`);
