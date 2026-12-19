jest.mock('@rwptms/shared', () => ({
  listLivekitParticipants: jest.fn(),
}));

import { listLivekitParticipants } from '@rwptms/shared';
import { mergeLivekitParticipantMetadata } from './livekit-metadata.util';

const list = listLivekitParticipants as jest.MockedFunction<
  typeof listLivekitParticipants
>;

describe('mergeLivekitParticipantMetadata', () => {
  it('preserves raisedHand and breakout fields while updating role', async () => {
    list.mockResolvedValue([
      {
        identity: 'user-1',
        metadata: JSON.stringify({
          role: 'attendee',
          raisedHand: true,
          breakoutId: 'bo-1',
          sessionId: 'sess-1',
        }),
      },
    ]);
    const merged = JSON.parse(
      await mergeLivekitParticipantMetadata(
        {
          apiKey: 'k',
          apiSecret: 's',
          wsUrl: 'ws://localhost',
          httpUrl: 'http://localhost',
        },
        'room',
        'user-1',
        { role: 'host' },
      ),
    ) as Record<string, unknown>;
    expect(merged).toEqual({
      role: 'host',
      raisedHand: true,
      breakoutId: 'bo-1',
      sessionId: 'sess-1',
    });
  });
});
