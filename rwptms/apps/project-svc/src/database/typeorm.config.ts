import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { KanbanColumn, Project, ProjectMember, ProjectTeam } from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.PROJECTS_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5435/rwptms_projects',
  entities: [Project, ProjectMember, ProjectTeam, KanbanColumn],
  migrations: ['apps/project-svc/src/database/migrations/*.ts'],
});
