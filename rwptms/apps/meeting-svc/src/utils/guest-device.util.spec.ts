import {
  hashGuestDeviceToken,
  issueGuestDeviceToken,
  resolveGuestDevice,
  verifyGuestDeviceToken,
} from './guest-device.util';

describe('guest device token', () => {
  it('issues a signed token whose hash verifies', () => {
    const issued = issueGuestDeviceToken();
    expect(verifyGuestDeviceToken(issued.token)).toBe(issued.hash);
    expect(hashGuestDeviceToken(issued.token)).toBe(issued.hash);
  });

  it('rejects a tampered token and issues a new one', () => {
    const issued = issueGuestDeviceToken();
    expect(verifyGuestDeviceToken(`${issued.token}x`)).toBeNull();
    const resolved = resolveGuestDevice('not-a-token');
    expect(resolved.token).not.toBe('not-a-token');
    expect(verifyGuestDeviceToken(resolved.token)).toBe(resolved.hash);
  });

  it('reuses a valid presented token', () => {
    const issued = issueGuestDeviceToken();
    expect(resolveGuestDevice(issued.token)).toEqual(issued);
  });
});
