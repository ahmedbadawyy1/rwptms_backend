import { createHash, timingSafeEqual } from 'crypto';
import {
  generatePasscode,
  hashPasscode,
  passcodeNeedsRehash,
  verifyPasscode,
} from './livekit';

describe('meeting passcodes', () => {
  it('keeps the existing 6-digit range without leading zeros', () => {
    for (let i = 0; i < 20; i += 1) {
      const code = generatePasscode();
      expect(code).toMatch(/^[1-9][0-9]{5}$/);
    }
  });

  it('stores new passcodes as salted scrypt with a version prefix', () => {
    const hash = hashPasscode('482913');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(hash.split('$')).toHaveLength(6);
    expect(hashPasscode('482913')).not.toBe(hash);
    expect(verifyPasscode('482913', hash)).toBe(true);
    expect(verifyPasscode('000000', hash)).toBe(false);
  });

  it('still verifies legacy unsalted SHA-256 hashes and marks them for upgrade', () => {
    const legacy = createHash('sha256').update('482913').digest('hex');
    expect(passcodeNeedsRehash(legacy)).toBe(true);
    expect(verifyPasscode('482913', legacy)).toBe(true);
    expect(verifyPasscode('111111', legacy)).toBe(false);
    expect(passcodeNeedsRehash(hashPasscode('482913'))).toBe(false);
  });

  it('compares hashes with timingSafeEqual', () => {
    const spy = jest.spyOn(require('crypto'), 'timingSafeEqual');
    const hash = hashPasscode('482913');
    expect(verifyPasscode('482913', hash)).toBe(true);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(timingSafeEqual).toBeDefined();
  });
});
