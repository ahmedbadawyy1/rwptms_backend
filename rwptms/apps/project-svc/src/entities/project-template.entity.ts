import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('project_templates')
export class ProjectTemplate {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 120 })
  slug!: string;

  @Column({ type: 'varchar', length: 200 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'default_columns', type: 'jsonb', default: () => "'[]'::jsonb" })
  defaultColumns!: unknown[];

  @Column({ name: 'default_issue_types', type: 'jsonb', default: () => "'[]'::jsonb" })
  defaultIssueTypes!: unknown[];

  @Column({ name: 'wiki_page_tree', type: 'jsonb', nullable: true })
  wikiPageTree!: Record<string, unknown> | null;

  @Column({ name: 'is_builtin', default: false })
  isBuiltin!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
