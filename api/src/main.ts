import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

import { ValidationPipe } from '@nestjs/common';

import cookieParser from 'cookie-parser';

import type { NestExpressApplication } from '@nestjs/platform-express';

import { parseTrustProxyHops } from './guest/client-ip.js';


async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // 프록시 뒤에서 실제 클라이언트 IP를 구분할 수 있게 합니다.
  app.set('trust proxy', parseTrustProxyHops(process.env.TRUST_PROXY_HOPS));


  app.use(cookieParser());

  // DTO 유효성 검증 설정
  app.useGlobalPipes(new ValidationPipe());

  // 서버 종료 시 생명주기 훅 활성화
  app.enableShutdownHooks();

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
