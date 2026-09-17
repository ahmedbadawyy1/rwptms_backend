import { randomInt } from 'crypto';
import { Repository } from 'typeorm';
import { Meeting } from '../entities';

const SEGMENTS = [3, 4, 3] as const;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz';

function randomSegment(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ALPHABET[randomInt(ALPHABET.length)];
  }
  return out;
}

export function generateMeetingCode(): string {
  return SEGMENTS.map((n) => randomSegment(n)).join('-');
}

/** Normalize user input: lowercase, strip spaces, keep hyphens. */
export function normalizeMeetingCode(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

export async function allocateUniqueMeetingCode(
  meetingRepo: Repository<Meeting>,
  maxAttempts = 20,
): Promise<string> {
  for (let i = 0; i < maxAttempts; i++) {
    const code = generateMeetingCode();
    const existing = await meetingRepo.findOne({
      where: { meetingCode: code },
      select: ['id'],
    });
    if (!existing) return code;
  }
  throw new Error('Failed to allocate unique meeting code');
}
