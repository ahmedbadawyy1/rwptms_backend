import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Project } from './project.entity.js';

@Entity('kanban_columns')
@Unique(['projectId', 'position'])
export class KanbanColumn {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'project_id' })
  @Index()
  projectId!: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'project_id' })
  project!: Project;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Column({ type: 'int' })
  position!: number;

  @Column({ type: 'varchar', length: 20, nullable: true, default: '#94A3B8' })
  color!: string | null;

  @Column({ name: 'is_done_col', default: false })
  isDoneCol!: boolean;
}
