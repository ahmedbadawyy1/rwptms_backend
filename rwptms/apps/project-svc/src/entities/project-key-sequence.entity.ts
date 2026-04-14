import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { Project } from './project.entity';

/** Per-project counter for RWPT-1, RWPT-2, … (§15 spec). */
@Entity('project_key_sequences')
export class ProjectKeySequence {
  @PrimaryColumn('uuid', { name: 'project_id' })
  projectId!: string;

  @OneToOne(() => Project, (p) => p.keySequence, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'project_id' })
  project!: Project;

  @Column({ name: 'last_issue_number', type: 'int', default: 0 })
  lastIssueNumber!: number;
}
