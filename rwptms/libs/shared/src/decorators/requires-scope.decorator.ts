import { SetMetadata } from '@nestjs/common';

export const SCOPES_KEY = 'required_scopes';
export const RequiresScope = (...scopes: string[]) => SetMetadata(SCOPES_KEY, scopes);

/** Marks a route as accepting org API keys with the given scopes. */
export const ALLOWS_API_KEY_SCOPES_KEY = 'allows_api_key_scopes';
export const AllowsApiKey = (...scopes: string[]) =>
  SetMetadata(ALLOWS_API_KEY_SCOPES_KEY, scopes);
