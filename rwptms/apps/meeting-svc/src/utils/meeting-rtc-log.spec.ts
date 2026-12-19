import { Logger } from '@nestjs/common';
import { logMeetingRtc } from './meeting-rtc-log';

describe('logMeetingRtc', () => {
  it('writes JSON with meetingId, participantId, identity, and event', () => {
    const logger = { log: jest.fn() } as unknown as Logger;
    logMeetingRtc(logger, {
      event: 'join',
      meetingId: 'meet-1',
      participantId: 'part-1',
      identity: 'u:user-1',
    });
    expect(logger.log).toHaveBeenCalledTimes(1);
    const line = (logger.log as jest.Mock).mock.calls[0][0] as string;
    expect(JSON.parse(line)).toEqual({
      event: 'join',
      meetingId: 'meet-1',
      participantId: 'part-1',
      identity: 'u:user-1',
    });
  });
});
