import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import {
  Page,
  Block,
  PageShareLink,
  PageCollaborator,
  PageComment,
} from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.NOTION_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5444/rwptms_notion',
  entities: [Page, Block, PageShareLink, PageCollaborator, PageComment],
  migrations: ['apps/notion-svc/src/database/migrations/*.ts'],
});
