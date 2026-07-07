import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { SupportTicketMessage } from './support-ticket-message.entity';

export type SupportTicketCategory = 'billing' | 'technical' | 'account' | 'other';
export type SupportTicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type SupportTicketStatus =
  | 'open'
  | 'in_progress'
  | 'waiting_customer'
  | 'resolved'
  | 'closed';

@Entity('support_tickets')
export class SupportTicket {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'org_id', type: 'uuid' })
  orgId!: string;

  @Column({ name: 'submitter_user_id', type: 'uuid' })
  submitterUserId!: string;

  @Column({ name: 'assigned_operator_id', type: 'uuid', nullable: true })
  assignedOperatorId!: string | null;

  @Column({ length: 255 })
  subject!: string;

  @Column({ length: 30, default: 'other' })
  category!: SupportTicketCategory;

  @Column({ length: 20, default: 'normal' })
  priority!: SupportTicketPriority;

  @Column({ length: 30, default: 'open' })
  status!: SupportTicketStatus;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt!: Date | null;

  @OneToMany(() => SupportTicketMessage, (m) => m.ticket)
  messages!: SupportTicketMessage[];
}
