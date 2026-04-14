import { RpcException } from '@nestjs/microservices';
import type { Repository } from 'typeorm';
import type { IssueLink } from '../entities/issue-link.entity';
import type { IssueLinkType } from '../constants/issue.enums';
import { ISSUE_LINK_TYPES } from '../constants/issue.enums';

/** Normalized types stored in DB (after resolving aliases). */
export const STORED_LINK_TYPES = new Set<string>([
  'blocks',
  'relates_to',
  'duplicates',
  'requires',
  'clones',
]);

export type NormalizeLinkResult = {
  sourceId: string;
  targetId: string;
  linkType: IssueLinkType | string;
};

/**
 * JP-100 — `is_required_by` is the inverse label for `requires` (swap direction).
 */
export function normalizeIssueLink(
  sourceId: string,
  targetId: string,
  linkType: string,
): NormalizeLinkResult {
  const raw = String(linkType ?? '').trim().toLowerCase();
  if (sourceId === targetId) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'Cannot link an issue to itself',
    });
  }

  if (raw === 'is_required_by') {
    return {
      sourceId: targetId,
      targetId: sourceId,
      linkType: 'requires',
    };
  }
  if (raw === 'is_blocked_by') {
    return {
      sourceId: targetId,
      targetId: sourceId,
      linkType: 'blocks',
    };
  }

  const allowed = new Set(ISSUE_LINK_TYPES.map((x) => String(x).toLowerCase()));
  if (!allowed.has(raw)) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: `Invalid link type. Allowed: ${ISSUE_LINK_TYPES.join(', ')}`,
    });
  }

  if (!STORED_LINK_TYPES.has(raw)) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: `Link type "${raw}" is not supported for persistence`,
    });
  }

  return { sourceId, targetId, linkType: raw };
}

/** JP-100 — prevent obvious invalid pairs (mutual blocks, duplicate mirrors). */
export async function assertLinkBusinessRules(
  linkRepo: Repository<IssueLink>,
  sourceId: string,
  targetId: string,
  linkType: string,
): Promise<void> {
  const lt = String(linkType).toLowerCase();
  if (lt === 'blocks') {
    const reverse = await linkRepo.findOne({
      where: { sourceId: targetId, targetId: sourceId, linkType: 'blocks' },
    });
    if (reverse) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Cannot add blocks link: the reverse blocks relationship already exists',
      });
    }
  }
  if (lt === 'duplicates') {
    const mirror = await linkRepo.findOne({
      where: { sourceId: targetId, targetId: sourceId, linkType: 'duplicates' },
    });
    if (mirror) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Duplicate link already exists in the opposite direction',
      });
    }
  }
}
