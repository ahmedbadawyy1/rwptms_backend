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

  it('lets the meeting organizer rejoin without the waiting room', () => {
    const owned = {
      ...meeting,
      organizerIdentityId: 'ident-host',
    } as Meeting;
    expect(
      service.shouldUseWaitingRoom(owned, {
        role: 'attendee',
        identityType: 'TASKIO_USER',
        taskioIdentityId: 'ident-host',
      } as MeetingParticipant),
    ).toBe(false);
    expect(
      service.shouldUseWaitingRoom(owned, {
        role: 'attendee',
        identityType: 'TASKIO_USER',
        taskioIdentityId: 'ident-other',
      } as MeetingParticipant),
    ).toBe(true);
  });

  it('lets a participant who already joined come back after leaving', () => {
    expect(
      service.shouldUseWaitingRoom(meeting, {
        role: 'attendee',
        identityType: 'TASKIO_USER',
        joinedAt: new Date('2026-12-27T00:00:00.000Z'),
        leftAt: new Date('2026-12-27T00:10:00.000Z'),
        lifecycleStatus: 'joined',
      } as MeetingParticipant),
    ).toBe(false);
    expect(
      service.shouldUseWaitingRoom(meeting, {
        role: 'attendee',
        identityType: 'GUEST',
        joinedAt: new Date('2026-12-27T00:00:00.000Z'),
        leftAt: new Date('2026-12-27T00:10:00.000Z'),
        lifecycleStatus: 'joined',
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
