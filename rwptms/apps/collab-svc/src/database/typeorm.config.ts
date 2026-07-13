import { DataSource } from 'typeorm';
import { config as loadEnv } from 'dotenv';
import { Whiteboard } from '../entities/whiteboard.entity';
import { LiveDocMeta } from '../entities/live-doc-meta.entity';

loadEnv();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.COLLAB_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5446/rwptms_collab',
  entities: [Whiteboard, LiveDocMeta],
  migrations: ['apps/collab-svc/src/database/migrations/*.ts'],
});
