import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import {
  KanbanColumn,
  Project,
  ProjectBoard,
  ProjectKeySequence,
  ProjectLabel,
  ProjectMember,
  SprintSnapshot,
  ProjectTeam,
  ProjectVersion,
  Sprint,
  Workflow,
} from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.PROJECTS_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5435/rwptms_projects',
  entities: [
    Project,
    ProjectKeySequence,
    ProjectBoard,
    Sprint,
    SprintSnapshot,
    ProjectVersion,
    ProjectLabel,
    ProjectMember,
    ProjectTeam,
    KanbanColumn,
    Workflow,
  ],
  migrations: ['apps/project-svc/src/database/migrations/*.ts'],
});
