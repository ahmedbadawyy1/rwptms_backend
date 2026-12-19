import { Meeting, MeetingParticipant } from '../entities';
import { MeetingIdentityService } from './meeting-identity.service';

describe('MeetingIdentityService waiting room', () => {
  const service = new MeetingIdentityService({} as never, {} as never, {} as never);

  const meeting = {
    id: 'meet-1',
    accessPolicy: {
      mode: 'anyone_with_link_approval',
      allowGuests: true,
      allowExternalWithoutAccount: true,
      requireAuthentication: false,
    },
    settings: { waitingRoomEnabled: true },
  } as Meeting;

  it('skips the waiting room for host and co-host participants', () => {
    expect(
      service.shouldUseWaitingRoom(meeting, {
        role: 'host',
        identityType: 'TASKIO_USER',
      } as MeetingParticipant),
    ).toBe(false);
    expect(
      service.shouldUseWaitingRoom(meeting, {
        role: 'co_host',
        identityType: 'TASKIO_USER',
      } as MeetingParticipant),
    ).toBe(false);
    expect(
      service.shouldUseWaitingRoom(meeting, {
        role: 'co_host',
        identityType: 'GUEST',
      } as MeetingParticipant),
    ).toBe(false);
  });

  it('still queues attendees when the waiting room is enabled', () => {
    expect(
      service.shouldUseWaitingRoom(meeting, {
        role: 'attendee',
        identityType: 'TASKIO_USER',
      } as MeetingParticipant),
    ).toBe(true);
    expect(
      service.shouldUseWaitingRoom(meeting, {
        role: 'attendee',
        identityType: 'GUEST',
      } as MeetingParticipant),
    ).toBe(true);
  });
});
