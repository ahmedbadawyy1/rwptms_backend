import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('org_meet_policies')
export class OrgMeetPolicy {
  @PrimaryColumn({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'meet_enabled', type: 'boolean', default: true })
  meetEnabled!: boolean;

  @Column({ name: 'allow_instant_meetings', type: 'boolean', default: true })
  allowInstantMeetings!: boolean;

  @Column({ name: 'allow_public_guest_join', type: 'boolean', default: true })
  allowPublicGuestJoin!: boolean;

  @Column({
    name: 'allow_open_links_without_passcode',
    type: 'boolean',
    default: true,
  })
  allowOpenLinksWithoutPasscode!: boolean;

  @Column({ name: 'default_passcode_enabled', type: 'boolean', default: false })
  defaultPasscodeEnabled!: boolean;

  @Column({
    name: 'default_waiting_room_enabled',
    type: 'boolean',
    default: false,
  })
  defaultWaitingRoomEnabled!: boolean;

  @Column({ name: 'allow_guest_chat', type: 'boolean', default: true })
  allowGuestChat!: boolean;

  @Column({ name: 'allow_guest_attachments', type: 'boolean', default: true })
  allowGuestAttachments!: boolean;

  @Column({ name: 'allow_cloud_recording', type: 'boolean', default: true })
  allowCloudRecording!: boolean;

  @Column({ name: 'allow_whiteboard', type: 'boolean', default: true })
  allowWhiteboard!: boolean;

  @Column({ name: 'allow_live_notes', type: 'boolean', default: true })
  allowLiveNotes!: boolean;

  @Column({ name: 'max_concurrent_live_meetings', type: 'int', nullable: true })
  maxConcurrentLiveMeetings!: number | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
