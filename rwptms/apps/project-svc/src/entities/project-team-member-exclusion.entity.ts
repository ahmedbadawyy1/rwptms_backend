import { Column, Entity, Unique, PrimaryGeneratedColumn, CreateDateColumn } from 'typeorm';

@Entity('project_team_member_exclusions')
@Unique(['projectId', 'teamId', 'userId'])
export class ProjectTeamMemberExclusion {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'project_id' })
  projectId!: string;

  @Column({ name: 'team_id' })
  teamId!: string;

  @Column({ name: 'user_id' })
  userId!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
