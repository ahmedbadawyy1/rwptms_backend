import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** Synthetic org row for no-login Taskio Meet personal meetings. */
@Entity('personal_meet_orgs')
export class PersonalMeetOrg {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid', unique: true })
  organizationId!: string;

  @Column({ type: 'varchar', length: 64, default: 'personal' })
  label!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
