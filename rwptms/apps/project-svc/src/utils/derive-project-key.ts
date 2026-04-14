/** Build a short issue-key prefix (max 10 chars) from a project name. */
export function deriveKeyFromName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9]+/g, ' ').trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  let k = words.map((w) => w[0]).join('').toUpperCase();
  if (k.length < 2) {
    k = cleaned.replace(/\s/g, '').toUpperCase().slice(0, 8);
  }
  if (k.length < 2) {
    k = 'PRJ';
  }
  return k.slice(0, 10);
}
