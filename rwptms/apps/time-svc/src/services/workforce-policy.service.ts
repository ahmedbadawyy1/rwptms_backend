import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { DataSource, IsNull, Repository } from 'typeorm';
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
    @InjectDataSource()
    private readonly dataSource: DataSource,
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

  /**
   * Normalize a workdays array. Returns Sun-Thu ([0,1,2,3,4]) when input is missing
   * or invalid. Values are clamped to 0..6 (0=Sun ... 6=Sat) and de-duplicated.
   */
  static normalizeWorkdays(input?: number[] | null): number[] {
    if (!Array.isArray(input) || input.length === 0) return [0, 1, 2, 3, 4];
    const cleaned = Array.from(
      new Set(
        input
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
      ),
    ).sort((a, b) => a - b);
    return cleaned.length > 0 ? cleaned : [0, 1, 2, 3, 4];
  }

  buildShiftWindow(date: string, shift: Shift, timezone?: string) {
    const zone = shift.timezone?.trim() || timezone?.trim() || 'UTC';
    let start = DateTime.fromISO(`${date}T${shift.startTime}`, { zone });
    let end = DateTime.fromISO(`${date}T${shift.endTime}`, { zone });
    if (end <= start) end = end.plus({ days: 1 });

    const workdays = WorkforcePolicyService.normalizeWorkdays(shift.workdays);
    // luxon: weekday is 1=Mon..7=Sun; convert to 0=Sun..6=Sat for storage.
    const dayOfWeek = start.weekday % 7;
    const isWorkday = workdays.includes(dayOfWeek);
    const expectedHours =
      parseFloat(String(shift.expectedHours ?? '0')) || 0;

    return {
      timezone: zone,
      startUtc: start.toUTC().toJSDate(),
      endUtc: end.toUTC().toJSDate(),
      // On a non-working weekday the shift exists for context but the user
      // owes 0 hours, which keeps fairness rules (no late, no overtime, etc.)
      // working naturally downstream.
      expectedShiftSecs: isWorkday
        ? Math.max(0, Math.round(expectedHours * 3600))
        : 0,
      gracePeriodMins: Math.max(0, shift.gracePeriodMins ?? 0),
      workdays,
      isWorkday,
    };
  }

  // ---------- Org-default shift helpers ----------

  /**
   * Returns the org-wide default shift assignment (the one with both
   * userId AND teamId null), if any.
   */
  async getOrgDefaultAssignment(orgId: string) {
    return this.shiftAssignmentRepo.findOne({
      where: {
        organizationId: orgId,
        userId: IsNull(),
        teamId: IsNull(),
        isActive: true,
      },
      order: { updatedAt: 'DESC', createdAt: 'DESC' },
    });
  }

  async getOrgDefault(orgId: string) {
    const assignment = await this.getOrgDefaultAssignment(orgId);
    if (!assignment) return null;
    const shift = await this.shiftRepo.findOne({
      where: {
        id: assignment.shiftId,
        organizationId: orgId,
        isActive: true,
      },
    });
    if (!shift) return null;
    return { assignment, shift };
  }

  /**
   * Promote a shift to be the org-wide default. Deactivates any prior
   * default to enforce the single-default invariant. Wrapped in a SERIALIZABLE
   * transaction so two concurrent admins cannot leave the org with two
   * active defaults.
   */
  async setOrgDefault(
    orgId: string,
    shiftId: string,
  ): Promise<
    | {
        ok: true;
        assignment: ShiftAssignment;
        shift: Shift;
        previousAssignmentId: string | null;
      }
    | { ok: false; code: 'SHIFT_NOT_FOUND' }
  > {
    return this.dataSource.transaction(
      'SERIALIZABLE',
      async (manager): Promise<
        | {
            ok: true;
            assignment: ShiftAssignment;
            shift: Shift;
            previousAssignmentId: string | null;
          }
        | { ok: false; code: 'SHIFT_NOT_FOUND' }
      > => {
        const shift = await manager.findOne(Shift, {
          where: { id: shiftId, organizationId: orgId, isActive: true },
        });
        if (!shift) {
          return { ok: false as const, code: 'SHIFT_NOT_FOUND' as const };
        }
        const previous = await manager.findOne(ShiftAssignment, {
          where: {
            organizationId: orgId,
            userId: IsNull(),
            teamId: IsNull(),
            isActive: true,
          },
          order: { updatedAt: 'DESC', createdAt: 'DESC' },
        });
        if (previous) {
          previous.isActive = false;
          await manager.save(previous);
        }
        const assignment = await manager.save(
          manager.create(ShiftAssignment, {
            organizationId: orgId,
            shiftId: shift.id,
            userId: null,
            teamId: null,
            startDate: null,
            endDate: null,
            isActive: true,
          }),
        );
        return {
          ok: true as const,
          assignment,
          shift,
          previousAssignmentId: previous?.id ?? null,
        };
      },
    );
  }

  async clearOrgDefault(orgId: string) {
    return this.dataSource.transaction(async (manager) => {
      const result = await manager
        .createQueryBuilder()
        .update(ShiftAssignment)
        .set({ isActive: false })
        .where('organization_id = :orgId', { orgId })
        .andWhere('user_id IS NULL')
        .andWhere('team_id IS NULL')
        .andWhere('is_active = true')
        .execute();
      return { cleared: Number(result.affected ?? 0) };
    });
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
