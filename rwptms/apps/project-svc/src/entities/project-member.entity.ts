import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Project } from './project.entity.js';
import { ProjectMemberRole } from '../constants/enums.js';

@Entity('project_members')
@Unique(['projectId', 'userId'])
export class ProjectMember {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'project_id' })
  projectId!: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'project_id' })
  project!: Project;

  @Column({ name: 'user_id' })
  userId!: string;

  @Column({
    type: 'varchar',
    length: 30,
    default: ProjectMemberRole.Contributor,
  })
  role!: ProjectMemberRole | string;

  @CreateDateColumn({ name: 'joined_at' })
  joinedAt!: Date;
}
