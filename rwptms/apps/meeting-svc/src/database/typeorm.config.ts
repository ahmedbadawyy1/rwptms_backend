import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import {
  Meeting,
  MeetingParticipant,
  MeetingChatAudit,
  MeetingRecordingEvent,
  MeetingRecording,
  MeetingEngagementEvent,
  MeetingAttachment,
  MeetingModerationEvent,
  OrgMeetPolicy,
  PersonalMeetOrg,
  TaskioIdentity,
  MeetingInvitation,
  MeetingBan,
  MeetingTranscriptSegment,
  MeetingMinutes,
  MeetingBreakoutSession,
  MeetingBreakoutAssignment,
  MeetingPoll,
  MeetingPollVote,
  MeetingQuestion,
  MeetingQuestionVote,
} from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.MEETING_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5445/rwptms_meeting',
  entities: [
    Meeting,
    MeetingParticipant,
    MeetingChatAudit,
    MeetingRecordingEvent,
    MeetingRecording,
    MeetingEngagementEvent,
    MeetingAttachment,
    MeetingModerationEvent,
    OrgMeetPolicy,
    PersonalMeetOrg,
    TaskioIdentity,
    MeetingInvitation,
    MeetingBan,
    MeetingTranscriptSegment,
    MeetingMinutes,
    MeetingBreakoutSession,
    MeetingBreakoutAssignment,
    MeetingPoll,
    MeetingPollVote,
    MeetingQuestion,
    MeetingQuestionVote,
  ],
  migrations: ['apps/meeting-svc/src/database/migrations/*.ts'],
});
