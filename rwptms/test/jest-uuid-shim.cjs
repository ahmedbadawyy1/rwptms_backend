// Lightweight CJS shim for `uuid` v13, which is pure ESM and breaks Jest's
// default CommonJS test environment. Jest unit tests don't care about RFC4122
// correctness — they just need a deterministic-ish v4-shaped string.
function v4() {
  // 8-4-4-4-12 hex chars, version nibble 4, variant nibble 8/9/a/b.
  let s = '';
  for (let i = 0; i < 32; i++) {
    const n = Math.floor(Math.random() * 16);
    if (i === 12) {
      s += '4';
    } else if (i === 16) {
      s += ((n & 0x3) | 0x8).toString(16);
    } else {
      s += n.toString(16);
    }
    if (i === 7 || i === 11 || i === 15 || i === 19) s += '-';
  }
  return s;
}

const noop = () => v4();

module.exports = {
  v1: noop,
  v3: noop,
  v4,
  v5: noop,
  v6: noop,
  v7: noop,
  validate: () => true,
  version: () => 4,
  parse: () => new Uint8Array(16),
  stringify: () => v4(),
  NIL: '00000000-0000-0000-0000-000000000000',
  MAX: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
};
