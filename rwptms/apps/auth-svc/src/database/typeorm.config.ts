import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import {
  AuthUser,
  RefreshToken,
  MfaSecret,
  PasswordResetToken,
  InvitationToken,
} from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.AUTH_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5433/rwptms_auth',
  entities: [
    AuthUser,
    RefreshToken,
    MfaSecret,
    PasswordResetToken,
    InvitationToken,
  ],
  migrations: ['apps/auth-svc/src/database/migrations/*.ts'],
});
