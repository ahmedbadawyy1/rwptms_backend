import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PERSONAL_MEET_ORG_ID } from '../constants/meeting.enums';
import { OrgMeetPolicy, PersonalMeetOrg } from '../entities';

/**
 * Ensures the synthetic personal Meet org + default open policy exist.
 * Used only by no-login Taskio Meet creates — portal orgs are untouched.
 */
@Injectable()
export class PersonalMeetOrgService {
  constructor(
    @InjectRepository(PersonalMeetOrg)
    private readonly personalRepo: Repository<PersonalMeetOrg>,
    @InjectRepository(OrgMeetPolicy)
    private readonly policyRepo: Repository<OrgMeetPolicy>,
  ) {}

  async ensurePersonalOrgId(): Promise<string> {
    const orgId = PERSONAL_MEET_ORG_ID;
    let row = await this.personalRepo.findOne({
      where: { organizationId: orgId },
    });
    if (!row) {
      row = await this.personalRepo.save(
        this.personalRepo.create({
          organizationId: orgId,
          label: 'personal',
        }),
      );
    }

    let policy = await this.policyRepo.findOne({
      where: { organizationId: orgId },
    });
    if (!policy) {
      policy = await this.policyRepo.save(
        this.policyRepo.create({
          organizationId: orgId,
          meetEnabled: true,
          allowInstantMeetings: true,
          allowPublicGuestJoin: true,
          allowOpenLinksWithoutPasscode: true,
          defaultPasscodeEnabled: false,
          defaultWaitingRoomEnabled: false,
          allowGuestChat: true,
          allowGuestAttachments: true,
          allowCloudRecording: true,
          allowWhiteboard: true,
          allowLiveNotes: true,
          maxConcurrentLiveMeetings: null,
        }),
      );
    }
    return orgId;
  }

  isPersonalOrg(orgId: string): boolean {
    return orgId === PERSONAL_MEET_ORG_ID;
  }
}
