import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { of } from 'rxjs';
import { InternalMeetingController } from './internal-meeting.controller';

describe('InternalMeetingController', () => {
  const meetingClient = { send: jest.fn() };
  const config = {
    get: jest.fn(),
  } as unknown as ConfigService;
  let controller: InternalMeetingController;

  beforeEach(() => {
    jest.clearAllMocks();
    (config.get as jest.Mock).mockReturnValue('svc-secret');
    meetingClient.send.mockReturnValue(of({ persisted: true }));
    controller = new InternalMeetingController(
      meetingClient as never,
      config,
    );
  });

  it('rejects ingest requests without the service key', async () => {
    await expect(
      controller.ingestTranscriptSegment(
        '11111111-1111-4111-a111-111111111111',
        { text: 'hello' },
        undefined,
        undefined,
        {},
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(meetingClient.send).not.toHaveBeenCalled();
  });

  it('forwards ingest when the service key matches', async () => {
    const result = await controller.ingestTranscriptSegment(
      '11111111-1111-4111-a111-111111111111',
      { text: 'hello', isFinal: true },
      'svc-secret',
      undefined,
      {},
    );
    expect(meetingClient.send).toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({ success: true, data: { persisted: true } }),
    );
  });
});
