import { Meeting, MeetingParticipant } from '../entities';
import { MeetingIdentityService } from './meeting-identity.service';

describe('MeetingIdentityService guest seat reuse', () => {
  const meeting = {
    id: 'meet-1',
    accessPolicy: {
      mode: 'anyone_with_link',
      allowGuests: true,
      allowExternalWithoutAccount: true,
      requireAuthentication: false,
    },
    settings: { waitingRoomEnabled: true },
  } as Meeting;

  function guest(partial: Partial<MeetingParticipant>): MeetingParticipant {
    return {
      id: 'guest-1',
      meetingId: 'meet-1',
      identityType: 'GUEST',
      role: 'attendee',
      displayName: 'First guest',
      email: null,
      lifecycleStatus: 'joined',
      guestDeviceHash: 'device-hash',
      leftAt: null,
      ...partial,
    } as MeetingParticipant;
  }

  function serviceWith(rows: MeetingParticipant[]) {
    const saved: MeetingParticipant[] = [];
    const participantRepo = {
      find: jest.fn().mockResolvedValue(rows),
      save: jest.fn(async (row: MeetingParticipant) => {
        saved.push(row);
        return row;
      }),
      create: jest.fn((row: MeetingParticipant) => row),
    };
    const service = new MeetingIdentityService(
      {} as never,
      {} as never,
      participantRepo as never,
    );
    return { service, participantRepo, saved };
  }

  it('does not reuse a guest seat that is still in the meeting', async () => {
    const live = guest({ id: 'live-guest', leftAt: null });
    const { service, participantRepo } = serviceWith([live]);

    const created = await service.findOrCreateParticipant(
      meeting,
      { kind: 'guest', displayName: 'Second guest' },
      'device-hash',
    );

    expect(participantRepo.find).toHaveBeenCalled();
    expect(created.id).toBeUndefined();
    expect(created.displayName).toBe('Second guest');
    expect(created.guestDeviceHash).toBe('device-hash');
    expect(live.displayName).toBe('First guest');
  });

  it('reuses a guest seat after that guest has left', async () => {
    const left = guest({
      id: 'left-guest',
      leftAt: new Date('2026-12-27T00:50:00.000Z'),
    });
    const { service } = serviceWith([left]);

    const reused = await service.findOrCreateParticipant(
      meeting,
      { kind: 'guest', displayName: 'First guest back' },
      'device-hash',
    );

    expect(reused.id).toBe('left-guest');
    expect(reused.displayName).toBe('First guest back');
  });
});
