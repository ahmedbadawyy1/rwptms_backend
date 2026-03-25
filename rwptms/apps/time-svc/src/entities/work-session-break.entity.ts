import {
  Column,
  CreateDateColumn,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  JoinColumn,
} from 'typeorm';
import { WorkSession } from './work-session.entity.js';

export const BREAK_TYPE_VALUES = ['break', 'lunch', 'other'] as const;
export type BreakType = (typeof BREAK_TYPE_VALUES)[number];

@Entity('work_session_breaks')
export class WorkSessionBreak {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'work_session_id' })
  workSessionId!: string;

  @Column({ name: 'break_type', type: 'varchar', length: 20 })
  breakType!: BreakType;

  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt!: Date;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt!: Date | null;

  @Column({ name: 'duration_secs', type: 'int', nullable: true })
  durationSecs!: number | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => WorkSession, (s: WorkSession) => s.breaks, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'work_session_id' })
  workSession!: WorkSession;
}
