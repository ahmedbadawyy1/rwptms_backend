import {
  listLivekitParticipants,
  type LivekitConfig,
} from '@rwptms/shared';

export async function mergeLivekitParticipantMetadata(
  livekit: LivekitConfig,
  roomName: string,
  identity: string,
  patch: Record<string, unknown>,
): Promise<string> {
  let current: Record<string, unknown> = {};
  try {
    const rows = await listLivekitParticipants(livekit, roomName);
    const row = rows.find((item) => String(item.identity ?? '') === identity);
    const raw = row?.metadata;
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        current = parsed as Record<string, unknown>;
      }
    }
  } catch {
    current = {};
  }
  return JSON.stringify({ ...current, ...patch });
}
