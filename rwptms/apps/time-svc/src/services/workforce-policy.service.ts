import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { firstValueFrom, of, timeout, catchError } from 'rxjs';
import { DateTime } from 'luxon';
import { NATS_PATTERNS } from '@rwptms/shared';
import {
  AttendanceDispute,
  HolidayCalendar,
  LeaveRequest,
  LocationPolicy,
  WorkModePolicy,
  Shift,
  ShiftAssignment,
} from '../entities';

type ScopedPolicy = {
  userId?: string | null;
  teamId?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
};

@Injectable()
export class WorkforcePolicyService {
  constructor(
    @InjectRepository(Shift)
    private readonly shiftRepo: Repository<Shift>,
    @InjectRepository(ShiftAssignment)
    private readonly shiftAssignmentRepo: Repository<ShiftAssignment>,
    @InjectRepository(LocationPolicy)
    private readonly locationPolicyRepo: Repository<LocationPolicy>,
    @InjectRepository(LeaveRequest)
    private readonly leaveRepo: Repository<LeaveRequest>,
    @InjectRepository(HolidayCalendar)
    private readonly holidayRepo: Repository<HolidayCalendar>,
    @InjectRepository(WorkModePolicy)
    private readonly workModePolicyRepo: Repository<WorkModePolicy>,
    @InjectRepository(AttendanceDispute)
    private readonly disputeRepo: Repository<AttendanceDispute>,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  async listUserTeamIds(userId: string, orgId: string): Promise<string[]> {
    const res = (await firstValueFrom(
      this.userClient
        .send(NATS_PATTERNS.USER.LIST_USER_TEAM_IDS, {
          userId,
          orgId,
          targetUserId: userId,
        })
        .pipe(
          timeout(5000),
          catchError(() => of({ teamIds: [] as string[] })),
        ),
    )) as { teamIds?: string[] };
    return Array.isArray(res?.teamIds) ? res.teamIds : [];
  }

  private pickBestScoped<T extends ScopedPolicy>(
    rows: T[],
    teamIds: string[],
  ): T | null {
    if (rows.length === 0) return null;
    const sorted = [...rows].sort((a, b) => {
      const rank = (row: ScopedPolicy) => {
        if (row.userId) return 3;
        if (row.teamId && teamIds.includes(row.teamId)) return 2;
        return 1;
      };
      const rankDiff = rank(b) - rank(a);
      if (rankDiff !== 0) return rankDiff;
      const aTime = (a.updatedAt ?? a.createdAt)?.getTime() ?? 0;
      const bTime = (b.updatedAt ?? b.createdAt)?.getTime() ?? 0;
      return bTime - aTime;
    });
    return sorted[0] ?? null;
  }

  async resolveShiftForDate(userId: string, orgId: string, date: string) {
    const teamIds = await this.listUserTeamIds(userId, orgId);
    const candidates = await this.shiftAssignmentRepo.find({
      where: { organizationId: orgId, isActive: true },
      order: { updatedAt: 'DESC', createdAt: 'DESC' },
    });
    const matches = candidates.filter((row) => {
      if (row.userId && row.userId !== userId) return false;
      if (row.teamId && !teamIds.includes(row.teamId)) return false;
      if (row.startDate && row.startDate > date) return false;
      if (row.endDate && row.endDate < date) return false;
      return true;
    });
    const picked = this.pickBestScoped(matches, teamIds);
    if (!picked) return null;
    const shift = await this.shiftRepo.findOne({
      where: { id: picked.shiftId, organizationId: orgId, isActive: true },
    });
    if (!shift) return null;
    return { assignment: picked, shift, teamIds };
  }

  async resolveLocationPolicy(userId: string, orgId: string) {
    const teamIds = await this.listUserTeamIds(userId, orgId);
    const policies = await this.locationPolicyRepo.find({
      where: { organizationId: orgId, isActive: true },
      order: { updatedAt: 'DESC', createdAt: 'DESC' },
    });
    const matches = policies.filter((row) => {
      if (row.userId && row.userId !== userId) return false;
      if (row.teamId && !teamIds.includes(row.teamId)) return false;
      return true;
    });
    return this.pickBestScoped(matches, teamIds);
  }

  async resolveWorkModePolicy(userId: string, orgId: string) {
    const teamIds = await this.listUserTeamIds(userId, orgId);
    const policies = await this.workModePolicyRepo.find({
      where: { organizationId: orgId, isActive: true },
      order: { updatedAt: 'DESC', createdAt: 'DESC' },
    });
    const matches = policies.filter((row) => {
      if (row.userId && row.userId !== userId) return false;
      if (row.teamId && !teamIds.includes(row.teamId)) return false;
      return true;
    });
    return this.pickBestScoped(matches, teamIds);
  }

  async getLeaveForDate(userId: string, orgId: string, date: string) {
    return this.leaveRepo.findOne({
      where: {
        organizationId: orgId,
        userId,
        status: 'approved',
      },
      order: { updatedAt: 'DESC' },
    }).then((leave) => {
      if (!leave) return null;
      if (leave.startDate > date || leave.endDate < date) return null;
      return leave;
    });
  }

  async getHolidayForDate(orgId: string, date: string, region?: string | null) {
    const rows = await this.holidayRepo.find({
      where: { organizationId: orgId, date },
      order: { updatedAt: 'DESC', createdAt: 'DESC' },
    });
    return (
      rows.find((row) => {
        if (!region || !row.region) return true;
        return row.region === region;
      }) ?? null
    );
  }

  buildShiftWindow(date: string, shift: Shift, timezone?: string) {
    const zone = shift.timezone?.trim() || timezone?.trim() || 'UTC';
    let start = DateTime.fromISO(`${date}T${shift.startTime}`, { zone });
    let end = DateTime.fromISO(`${date}T${shift.endTime}`, { zone });
    if (end <= start) end = end.plus({ days: 1 });
    return {
      timezone: zone,
      startUtc: start.toUTC().toJSDate(),
      endUtc: end.toUTC().toJSDate(),
      expectedShiftSecs: Math.max(
        0,
        Math.round((parseFloat(String(shift.expectedHours ?? '0')) || 0) * 3600),
      ),
      gracePeriodMins: Math.max(0, shift.gracePeriodMins ?? 0),
    };
  }

  private haversineKm(
    lat1: number,
    lng1: number,
    lat2: number,
    lng2: number,
  ): number {
    const toRad = (n: number) => (n * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  validateLocation(
    policy: LocationPolicy | null,
    workModePolicy: WorkModePolicy | null,
    input: { lat?: number | null; lng?: number | null },
    mode: 'checkin' | 'checkout',
  ) {
    if (workModePolicy?.mode === 'remote' && !workModePolicy.strictLocation) {
      return { status: 'not_required' as const, distanceKm: null };
    }
    if (workModePolicy?.mode === 'hybrid' && !workModePolicy.strictLocation) {
      return { status: 'not_required' as const, distanceKm: null };
    }
    if (!policy) {
      return { status: 'not_required' as const, distanceKm: null };
    }
    const enforced =
      mode === 'checkin' ? policy.enforceOnCheckin : policy.enforceOnCheckout;
    if (!enforced) {
      return { status: 'not_required' as const, distanceKm: null };
    }
    if (input.lat == null || input.lng == null) {
      return { status: 'rejected' as const, distanceKm: null };
    }
    const distanceKm = this.haversineKm(
      input.lat,
      input.lng,
      parseFloat(String(policy.allowedLocationLat)),
      parseFloat(String(policy.allowedLocationLng)),
    );
    const radiusKm = parseFloat(String(policy.allowedRadiusKm ?? '0')) || 0;
    if (distanceKm <= radiusKm) {
      return { status: 'validated' as const, distanceKm };
    }
    return { status: 'rejected' as const, distanceKm };
  }
}
