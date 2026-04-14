import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Per-project counter for issue keys (`{projectKey}-n`). No local FK — `project_id`
 * references project-svc projects (cross-DB).
 */
@Entity('issue_sequences')
export class IssueSequence {
  @PrimaryColumn('uuid', { name: 'project_id' })
  projectId!: string;

  @Column({ name: 'last_number', type: 'int', default: 0 })
  lastNumber!: number;
}
