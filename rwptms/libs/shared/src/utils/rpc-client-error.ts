/**
 * NATS / Nest ClientProxy errors often nest payloads under `error`, `response`, `err`, or `data`.
 * The gateway HTTP filter must unwrap these or clients only see INTERNAL_ERROR.
 */
export function stringifyRpcMessage(m: unknown): string | undefined {
  if (typeof m === 'string' && m.trim()) return m;
  if (Array.isArray(m)) return m.map(String).join('; ');
  return undefined;
}

/**
 * Returns the innermost `{ code, message }` pair found by walking common Nest/NATS shapes.
 */
export function extractStructuredRpcError(
  root: unknown,
  maxDepth = 12,
): { code: string; message: string } | null {
  const walk = (o: unknown, depth: number): { code: string; message: string } | null => {
    if (depth > maxDepth || !o || typeof o !== 'object') return null;
    const r = o as Record<string, unknown>;

    const msg = stringifyRpcMessage(r.message);
    const code = typeof r.code === 'string' ? r.code : undefined;
    if (msg && code) return { code, message: msg };

    const child = r.error ?? r.response ?? r.err ?? r.data;
    if (child && child !== o) {
      const inner = walk(child, depth + 1);
      if (inner) return inner;
    }
    return null;
  };

  if (root instanceof Error) {
    const e = root as Error & {
      response?: unknown;
      error?: unknown;
      data?: unknown;
    };
    const fromProps =
      walk(e.response, 0) ??
      walk(e.error, 0) ??
      walk(e.data, 0);
    if (fromProps) return fromProps;
  }

  return walk(root, 0);
}
