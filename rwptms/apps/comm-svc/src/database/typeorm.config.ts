import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import {
  Channel,
  ChannelMember,
  Message,
  MessageAttachment,
  VoiceRoom,
  VoiceParticipant,
} from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.COMM_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5443/rwptms_comm',
  entities: [Channel, ChannelMember, Message, MessageAttachment, VoiceRoom, VoiceParticipant],
  migrations: ['apps/comm-svc/src/database/migrations/*.ts'],
});
