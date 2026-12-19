import { isUuid, parseLivekitIdentity } from './livekit-identity.util';

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const SESSION_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const PARTICIPANT_ID = '123e4567-e89b-42d3-a456-426614174000';

describe('parseLivekitIdentity', () => {
  it('parses portal primary identity u:<uid>', () => {
    expect(parseLivekitIdentity(`u:${USER_ID}`)).toEqual({
      kind: 'portal_user',
      userId: USER_ID,
    });
  });

  it('parses portal additional-device identity u:<uid>:s:<sid>', () => {
    expect(parseLivekitIdentity(`u:${USER_ID}:s:${SESSION_ID}`)).toEqual({
      kind: 'portal_device',
      userId: USER_ID,
      sessionId: SESSION_ID,
    });
  });

  it('parses guest identity guest-<pid>', () => {
    expect(parseLivekitIdentity(`guest-${PARTICIPANT_ID}`)).toEqual({
      kind: 'guest',
      participantId: PARTICIPANT_ID,
    });
  });

  it('parses standalone Meet host identity host-<pid>', () => {
    expect(parseLivekitIdentity(`host-${PARTICIPANT_ID}`)).toEqual({
      kind: 'meet_host',
      participantId: PARTICIPANT_ID,
    });
  });

  it('parses Taskio Meet attendee identity user-<pid>', () => {
    expect(parseLivekitIdentity(`user-${PARTICIPANT_ID}`)).toEqual({
      kind: 'meet_user',
      participantId: PARTICIPANT_ID,
    });
  });

  it('parses a bare legacy userId', () => {
    expect(parseLivekitIdentity(USER_ID)).toEqual({
      kind: 'legacy_user',
      userId: USER_ID,
    });
  });

  it('treats malformed prefixed identities as the matching kind with empty ids', () => {
    expect(parseLivekitIdentity('u:')).toEqual({
      kind: 'portal_user',
      userId: '',
    });
    expect(parseLivekitIdentity('u::s:')).toEqual({
      kind: 'portal_device',
      userId: '',
      sessionId: '',
    });
    expect(parseLivekitIdentity(`u:${USER_ID}:s:`)).toEqual({
      kind: 'portal_device',
      userId: USER_ID,
      sessionId: '',
    });
    expect(parseLivekitIdentity('guest-')).toEqual({
      kind: 'guest',
      participantId: '',
    });
    expect(parseLivekitIdentity('host-')).toEqual({
      kind: 'meet_host',
      participantId: '',
    });
    expect(parseLivekitIdentity('user-')).toEqual({
      kind: 'meet_user',
      participantId: '',
    });
  });

  it('treats empty and non-prefixed garbage as legacy_user', () => {
    expect(parseLivekitIdentity('')).toEqual({
      kind: 'legacy_user',
      userId: '',
    });
    expect(parseLivekitIdentity('   ')).toEqual({
      kind: 'legacy_user',
      userId: '',
    });
    expect(parseLivekitIdentity('not-a-known-prefix')).toEqual({
      kind: 'legacy_user',
      userId: 'not-a-known-prefix',
    });
  });

  it('accepts only UUID strings for uuid-column queries', () => {
    expect(isUuid(USER_ID)).toBe(true);
    expect(isUuid(`host-${PARTICIPANT_ID}`)).toBe(false);
    expect(isUuid(`u:${USER_ID}`)).toBe(false);
    expect(isUuid(`user-${PARTICIPANT_ID}`)).toBe(false);
    expect(isUuid('user-1')).toBe(false);
    expect(isUuid('')).toBe(false);
    expect(isUuid(null)).toBe(false);
  });
});
