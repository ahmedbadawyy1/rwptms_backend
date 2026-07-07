import { SetMetadata } from '@nestjs/common';
import type { FeatureKey } from './feature-keys.enum';

export const FEATURE_KEY_METADATA = 'entitlement:feature';
export const SEAT_REQUIRED_METADATA = 'entitlement:seat_required';

export const RequiresFeature = (...keys: FeatureKey[]) =>
  SetMetadata(FEATURE_KEY_METADATA, keys);

export const RequiresSeat = () => SetMetadata(SEAT_REQUIRED_METADATA, true);
