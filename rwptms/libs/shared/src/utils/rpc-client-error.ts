/**
 * NATS / Nest ClientProxy errors often nest payloads under `error`, `response`, `err`, or `data`.
 * The gateway HTTP filter must unwrap these or clients only see INTERNAL_ERROR.
 */
import { RpcException } from '@nestjs/microservices';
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

    // Nest RpcExceptionsHandler wraps unhandled DB errors as generic 500s
    if (
      msg === 'Internal server error' &&
      typeof r.status === 'string' &&
      r.status === 'error'
    ) {
      const driver = r.driverError ?? (r as { detail?: string }).detail;
      if (driver && typeof driver === 'object') {
        const d = driver as { code?: string; detail?: string };
        if (d.code === '23505') {
          return {
            code: 'CONFLICT',
            message: 'A record with this email already exists',
          };
        }
      }
    }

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

/** Re-throw a Nest/NATS client error preserving `{ code, message }` when present. */
export function rethrowRpcClientError(
  err: unknown,
  fallback: { code: string; message: string },
): never {
  const nested = extractStructuredRpcError(err);
  if (nested) {
    throw new RpcException(nested);
  }
  throw new RpcException(fallback);
}
