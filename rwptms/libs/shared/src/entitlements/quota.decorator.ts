import { SetMetadata } from '@nestjs/common';

export const QUOTA_METRIC_METADATA = 'entitlement:quota_metric';

/** Check billing quota before handler runs. Metric: seats | projects | storage_bytes | collab.meetings.hours | ... */
export const RequiresQuota = (metric: string) =>
  SetMetadata(QUOTA_METRIC_METADATA, metric);
