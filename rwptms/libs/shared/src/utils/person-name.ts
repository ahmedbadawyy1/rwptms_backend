/** Title-case a single name token (supports hyphenated names). */
export function titleCaseNameToken(token: string): string {
  const t = token.trim();
  if (!t) return '';
  return t
    .split('-')
    .map((part) =>
      part.length > 0
        ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
        : '',
    )
    .join('-');
}

/** Normalize person first/last name for storage (Title Case, not ALL lower). */
export function normalizePersonName(value: string | null | undefined): string {
  if (value == null) return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed
    .split(/\s+/)
    .map((word) => titleCaseNameToken(word))
    .join(' ');
}