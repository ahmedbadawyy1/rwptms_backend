import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { Meeting, MeetingParticipant } from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.MEETING_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5445/rwptms_meeting',
  entities: [Meeting, MeetingParticipant],
  migrations: ['apps/meeting-svc/src/database/migrations/*.ts'],
});
