import { Controller, Module, Post, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request } from 'express';
import request from 'supertest';
import {
  LIVEKIT_WEBHOOK_CONTENT_TYPE,
  registerLivekitWebhookBodyParser,
} from './livekit-webhook-body';

@Controller()
class ProbeController {
  @Post('livekit/webhook')
  handle(@Req() req: Request & { rawBody?: Buffer }) {
    return {
      raw: req.rawBody ? req.rawBody.toString('utf8') : null,
    };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

async function startProbe(registerLivekitParser: boolean) {
  const app = await NestFactory.create<NestExpressApplication>(ProbeModule, {
    rawBody: true,
    logger: false,
  });
  if (registerLivekitParser) {
    registerLivekitWebhookBodyParser(app);
  }
  await app.init();
  return app;
}

describe('registerLivekitWebhookBodyParser', () => {
  it('leaves rawBody empty for LiveKit Content-Type when only the default JSON parser is registered', async () => {
    const app = await startProbe(false);
    try {
      const res = await request(app.getHttpServer())
        .post('/livekit/webhook')
        .set('Content-Type', LIVEKIT_WEBHOOK_CONTENT_TYPE)
        .send('{"event":"room_started"}');

      expect(res.status).toBe(201);
      expect(res.body.raw).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('captures the raw LiveKit webhook body for signature verification', async () => {
    const app = await startProbe(true);
    const payload = '{"event":"participant_left","room":{"name":"rwptms-meeting-abc"}}';
    try {
      const res = await request(app.getHttpServer())
        .post('/livekit/webhook')
        .set('Content-Type', LIVEKIT_WEBHOOK_CONTENT_TYPE)
        .send(payload);

      expect(res.status).toBe(201);
      expect(res.body.raw).toBe(payload);
    } finally {
      await app.close();
    }
  });
});
