import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { WorkflowConfigV2 } from '@rwptms/shared';

@Entity('workflows')
@Index('idx_workflows_project', ['projectId'])
export class Workflow {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'project_id', type: 'uuid' })
  projectId!: string;

  @Column({ type: 'varchar', length: 120 })
  name!: string;

  @Column({ name: 'is_default', type: 'boolean', default: false })
  isDefault!: boolean;

  @Column({ name: 'config_v2', type: 'jsonb' })
  configV2!: WorkflowConfigV2;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
