import {
  canRoleShareScreen,
  computeMeetingMediaDefaults,
  computeMeetingPublishSources,
  isScreenShareSource,
  resolveScreenSharePolicy,
} from './meeting-publish-grants';

describe('meeting publish grants', () => {
  it('defaults missing screenSharePolicy to everyone', () => {
    expect(resolveScreenSharePolicy(undefined)).toBe('everyone');
    expect(resolveScreenSharePolicy({})).toBe('everyone');
    expect(resolveScreenSharePolicy({ screenSharePolicy: 'host_only' })).toBe(
      'host_only',
    );
  });

  describe('policy matrix', () => {
    const roles = ['host', 'co_host', 'attendee'] as const;
    const policies = ['everyone', 'host_cohosts', 'host_only'] as const;

    it.each(policies)('everyone/host_cohosts/host_only share rights for %s', (policy) => {
      for (const role of roles) {
        const allowed =
          policy === 'everyone' ||
          (policy === 'host_cohosts' && (role === 'host' || role === 'co_host')) ||
          (policy === 'host_only' && role === 'host');
        expect(canRoleShareScreen(role, policy)).toBe(allowed);
        const sources = computeMeetingPublishSources({
          role,
          allowParticipantsToUnmute: true,
          screenSharePolicy: policy,
        });
        expect(sources.includes('screen_share')).toBe(allowed);
        expect(sources.includes('screen_share_audio')).toBe(allowed);
        expect(sources).toContain('camera');
        expect(sources).toContain('microphone');
      }
    });
  });

  it('omits SCREEN_SHARE for a host_only participant token', () => {
    expect(
      computeMeetingPublishSources({
        role: 'attendee',
        allowParticipantsToUnmute: true,
        screenSharePolicy: 'host_only',
      }),
    ).toEqual(['camera', 'microphone']);
  });

  it('keeps host microphone when participants cannot unmute', () => {
    expect(
      computeMeetingPublishSources({
        role: 'host',
        allowParticipantsToUnmute: false,
        screenSharePolicy: 'everyone',
      }),
    ).toEqual(['camera', 'microphone', 'screen_share', 'screen_share_audio']);
    expect(
      computeMeetingPublishSources({
        role: 'co_host',
        allowParticipantsToUnmute: false,
        mutedByHost: true,
        screenSharePolicy: 'host_cohosts',
      }),
    ).toEqual(['camera', 'microphone', 'screen_share', 'screen_share_audio']);
  });

  it('strips participant microphone when unmute is locked or host-muted', () => {
    expect(
      computeMeetingPublishSources({
        role: 'attendee',
        allowParticipantsToUnmute: false,
        screenSharePolicy: 'everyone',
      }),
    ).toEqual(['camera', 'screen_share', 'screen_share_audio']);
    expect(
      computeMeetingPublishSources({
        role: 'attendee',
        allowParticipantsToUnmute: true,
        mutedByHost: true,
        screenSharePolicy: 'everyone',
      }),
    ).toEqual(['camera', 'screen_share', 'screen_share_audio']);
  });

  it('mutes non-moderators on muteOnEntry and keeps additional devices all-off', () => {
    expect(
      computeMeetingMediaDefaults({
        role: 'attendee',
        muteOnEntry: true,
      }),
    ).toEqual({ microphone: false, camera: true, speaker: true });
    expect(
      computeMeetingMediaDefaults({
        role: 'host',
        muteOnEntry: true,
      }),
    ).toEqual({ microphone: true, camera: true, speaker: true });
    expect(
      computeMeetingMediaDefaults({
        role: 'co_host',
        muteOnEntry: true,
      }),
    ).toEqual({ microphone: true, camera: true, speaker: true });
    expect(
      computeMeetingMediaDefaults({
        joinMode: 'additional',
        role: 'host',
        muteOnEntry: false,
      }),
    ).toEqual({ microphone: false, camera: false, speaker: false });
    expect(
      computeMeetingMediaDefaults({
        role: 'attendee',
        muteOnEntry: false,
      }),
    ).toEqual({ microphone: true, camera: true, speaker: true });
  });

  it('detects LiveKit screen-share sources', () => {
    expect(isScreenShareSource('SCREEN_SHARE')).toBe(true);
    expect(isScreenShareSource('screen_share_audio')).toBe(true);
    expect(isScreenShareSource(3)).toBe(true);
    expect(isScreenShareSource('microphone')).toBe(false);
  });
});
