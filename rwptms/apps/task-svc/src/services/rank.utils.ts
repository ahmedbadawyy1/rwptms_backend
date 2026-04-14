const ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const MIN_CHAR = ALPHABET[0];
const MAX_CHAR = ALPHABET[ALPHABET.length - 1];

function indexOf(ch: string): number {
  const idx = ALPHABET.indexOf(ch);
  return idx < 0 ? 0 : idx;
}

/**
 * Returns a lexicographically sortable rank string between `left` and `right`.
 * When either side is missing, generates before/after respectively.
 */
export function rankBetween(
  left: string | null | undefined,
  right: string | null | undefined,
): string {
  const a = left ?? '';
  const b = right ?? '';

  if (a && b && a >= b) return `${a}${MIN_CHAR}`;

  let i = 0;
  let prefix = '';
  for (;;) {
    const leftDigit = i < a.length ? indexOf(a[i]) : 0;
    const rightDigit = i < b.length ? indexOf(b[i]) : ALPHABET.length - 1;

    if (rightDigit - leftDigit > 1) {
      const mid = Math.floor((leftDigit + rightDigit) / 2);
      return prefix + ALPHABET[mid];
    }

    prefix += i < a.length ? a[i] : MIN_CHAR;
    i++;
  }
}

export function rankAfter(last: string | null | undefined): string {
  return rankBetween(last ?? null, null);
}
