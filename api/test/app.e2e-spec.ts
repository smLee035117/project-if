import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('종료된 V1 HTTP 경로는 등록되어 있지 않다', async () => {
    const client = request(app.getHttpServer());
    for (const path of [
      '/plays',
      '/plays/scenarios/blackout_test_01',
      '/plays/cookie-check',
      '/plays/test-play-id',
    ]) {
      await client.get(path).expect(404);
    }

    for (const path of ['/plays', '/plays/echo', '/plays/test-play-id/choices']) {
      await client.post(path).send({}).expect(404);
    }
  });

  afterEach(async () => {
    await app.close();
  });
});
