import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { Meeting } from '../entities';
import { JOIN_WINDOW_MINUTES_BEFORE } from '../constants/meeting.enums';

function isJoinWindowOpen(meeting: Meeting, now = Date.now()): boolean {
  if (meeting.status === 'cancelled' || meeting.status === 'ended') {
    return false;
  }
  if (meeting.kind === 'instant' || meeting.status === 'live') {
    return meeting.endsAt.getTime() >= now;
  }
  const windowStart =
    meeting.startsAt.getTime() - JOIN_WINDOW_MINUTES_BEFORE * 60_000;
  const windowEnd = meeting.endsAt.getTime();
  if (now < windowStart) return false;
  if (now > windowEnd) return false;
  return true;
}

/**
 * Resolve a fixed series (or one-off) join token to the occurrence that
 * should back LiveKit / collab operations right now.
 */
export async function resolveMeetingFromJoinToken(
  meetingRepo: Repository<Meeting>,
  joinToken: string,
  opts?: { requireJoinable?: boolean },
): Promise<Meeting> {
  const anchor = await meetingRepo.findOne({ where: { joinToken } });
  if (!anchor || anchor.status === 'cancelled') {
    throw new RpcException({
      code: 'NOT_FOUND',
      message: 'Meeting not found',
    });
  }

  if (!anchor.seriesId || !anchor.recurrenceRule) {
    return anchor;
  }

  const occurrences = await meetingRepo.find({
    where: { seriesId: anchor.seriesId },
    order: { startsAt: 'ASC' },
  });
  const active = occurrences.filter(
    (o) => o.status !== 'cancelled' && o.status !== 'ended',
  );

  const live = active.find((o) => o.status === 'live');
  if (live) return live;

  const inWindow = active.find((o) => isJoinWindowOpen(o));
  if (inWindow) return inWindow;

  const now = Date.now();
  const upcoming = active.find((o) => o.endsAt.getTime() >= now);
  if (upcoming) {
    if (opts?.requireJoinable && !isJoinWindowOpen(upcoming)) {
      throw new RpcException({
        code: 'TOO_EARLY',
        message: `Meeting opens ${JOIN_WINDOW_MINUTES_BEFORE} minutes before start`,
      });
    }
    return upcoming;
  }

  throw new RpcException({
    code: 'MEETING_ENDED',
    message: 'This meeting series has no upcoming occurrences',
  });
}
