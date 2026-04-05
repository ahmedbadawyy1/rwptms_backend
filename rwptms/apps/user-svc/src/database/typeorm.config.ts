import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { Organization, User, Team, TeamMember } from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.USERS_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5434/rwptms_users',
  entities: [Organization, User, Team, TeamMember],
  migrations: ['apps/user-svc/src/database/migrations/*.ts'],
});
