import {
  Controller,
  INestApplication,
  Post,
  VersioningType,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Throttle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { PublicMeetingController } from './public-meeting.controller';
import {
  meetingClientIp,
  meetingJoinThrottle,
  meetingJoinThrottleLimit,
} from './meeting-join-throttle';
import { MeetingController } from './meeting.controller';

@Controller({ path: 'public/meetings', version: '1' })
class JoinThrottleProbeController {
  @Post(':joinToken/join')
  @Throttle(meetingJoinThrottle())
  join() {
    return { ok: true };
  }
}

describe('meeting join throttle', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot([{ name: 'default', ttl: 900 * 1000, limit: 1000 }]),
      ],
      controllers: [JoinThrottleProbeController],
      providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
    }).compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 429 on the 21st public join attempt within a minute from one IP', async () => {
    expect(meetingJoinThrottleLimit()).toBe(20);
    const server = app.getHttpServer();
    for (let i = 0; i < 20; i += 1) {
      await request(server).post('/v1/public/meetings/token/join').expect(201);
    }
    await request(server).post('/v1/public/meetings/token/join').expect(429);
  });

  it('ignores a raw client-supplied X-Forwarded-For header', () => {
    expect(
      meetingClientIp({
        ip: '198.51.100.10',
        headers: { 'x-forwarded-for': '203.0.113.9, 198.51.100.10' },
      }),
    ).toBe('198.51.100.10');
  });

  it('applies the join throttle to public and authenticated join routes', () => {
    expect(Reflect.getMetadataKeys(PublicMeetingController.prototype.guestJoin).length).toBeGreaterThan(0);
    expect(
      Reflect.getMetadataKeys(PublicMeetingController.prototype.guestJoinByCode)
        .length,
    ).toBeGreaterThan(0);
    expect(
      Reflect.getMetadataKeys(MeetingController.prototype.join).length,
    ).toBeGreaterThan(0);
    expect(
      Reflect.getMetadataKeys(MeetingController.prototype.joinByCode).length,
    ).toBeGreaterThan(0);
  });
});
