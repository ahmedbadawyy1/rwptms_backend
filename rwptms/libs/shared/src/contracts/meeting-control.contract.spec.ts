import {
  MEETING_CONTROL_CONTRACT_NOTES,
  MEETING_CONTROL_LEGACY_TYPES,
  MEETING_CONTROL_ORIGIN_SERVER,
  MEETING_CONTROL_PACKET_VERSION,
  MEETING_CONTROL_TOPIC,
  MEETING_CONTROL_TOPICS,
  MEETING_CONTROL_TYPES,
  meetingControlSeqRedisKey,
} from './meeting-control.contract';

describe('meeting-control.contract', () => {
  it('exports topics, envelope constants, and legacy type aliases', () => {
    expect(MEETING_CONTROL_TOPIC).toBe('meeting.control');
    expect(MEETING_CONTROL_TOPICS).toContain('meeting.control');
    expect(MEETING_CONTROL_TOPICS).toContain('meeting.polls');
    expect(MEETING_CONTROL_TOPICS).toContain('meeting.qa');
    expect(MEETING_CONTROL_TOPICS).toContain('meeting.reactions');
    expect(MEETING_CONTROL_TOPICS).toContain('meeting.breakout');
    expect(MEETING_CONTROL_PACKET_VERSION).toBe(1);
    expect(MEETING_CONTROL_ORIGIN_SERVER).toBe('server');
    expect(MEETING_CONTROL_LEGACY_TYPES.HOST_CHANGED).toBe('host_changed');
    expect(MEETING_CONTROL_LEGACY_TYPES.HOST_PROMOTED).toBe('host_promoted');
    expect(MEETING_CONTROL_TYPES.MUTE_ALL).toBe('meeting.mute_all');
    expect(MEETING_CONTROL_TYPES.ROLE_CHANGED).toBe('meeting.role_changed');
    expect(MEETING_CONTROL_TYPES.CHAT_MESSAGE).toBe('meeting.chat.message');
    expect(MEETING_CONTROL_TYPES.HAND_CHANGED).toBe('meeting.hand_changed');
    expect(MEETING_CONTROL_TYPES.REACTION).toBe('meeting.reaction');
    expect(MEETING_CONTROL_TYPES.JOIN_BEFORE_HOST_ADMITTED).toBe(
      'meeting.join_before_host.admitted',
    );
    expect(MEETING_CONTROL_TYPES.ENDED).toBe('meeting.ended');
    expect(MEETING_CONTROL_TYPES.CAPTION).toBe('meeting.caption');
    expect(MEETING_CONTROL_TYPES.TRANSCRIPTION_STATE).toBe(
      'meeting.transcription.state',
    );
    expect(MEETING_CONTROL_TYPES.TRANSCRIPTION_STATE_LEGACY).toBe(
      'meeting.transcription_state',
    );
    expect(MEETING_CONTROL_TYPES.LOCK_CHANGED).toBe('meeting.lock_changed');
    expect(MEETING_CONTROL_TYPES.HANDS_LOWERED_ALL).toBe(
      'meeting.hands_lowered_all',
    );
    expect(MEETING_CONTROL_TYPES.BREAKOUT_ASSIGNED).toBe(
      'meeting.breakout.assigned',
    );
    expect(MEETING_CONTROL_TYPES.BREAKOUT_BROADCAST).toBe(
      'meeting.breakout.broadcast',
    );
    expect(MEETING_CONTROL_TYPES.BREAKOUT_CLOSED).toBe(
      'meeting.breakout.closed',
    );
    expect(MEETING_CONTROL_TYPES.POLL_LAUNCHED).toBe('meeting.poll.launched');
    expect(MEETING_CONTROL_TYPES.QA_SUBMITTED).toBe('meeting.qa.submitted');
    expect(meetingControlSeqRedisKey('abc')).toBe('meeting:ctrl-seq:abc');
    expect(MEETING_CONTROL_CONTRACT_NOTES.join(' ')).toMatch(/hostSecret/);
  });
});
