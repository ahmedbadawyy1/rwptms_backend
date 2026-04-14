import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Project } from './project.entity';

@Entity('kanban_columns')
@Unique(['boardId', 'position'])
export class KanbanColumn {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'project_id' })
  @Index()
  projectId!: string;

  @Column({ name: 'board_id', type: 'uuid', nullable: true })
  @Index()
  boardId!: string | null;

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

  /** V2: explicit board mapping from workflow statuses to visual column */
  @Column({ name: 'mapped_status_ids', type: 'text', array: true, default: '{}' })
  mappedStatusIds!: string[];
}
