import type { IApiResponse, IPaginationMeta } from '@rwptms/shared';

export function wrapResponse<T>(
  data: T,
  meta?: IPaginationMeta,
  requestId?: string,
): IApiResponse<T> {
  const out: IApiResponse<T> = {
    success: true,
    data,
  };
  if (meta) out.meta = meta;
  if (requestId) out.request_id = requestId;
  return out;
}
