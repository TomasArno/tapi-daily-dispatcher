import type { PROVIDER_HEALTH_ERROR_KIND } from '../constants/update-provider-health.constants.js';
import type { HealthConflict } from './update-provider-health.types.js';

/** Why a manual pause was refused: the end is not in the future, or the save kept conflicting. */
export type PauseProviderError =
  { readonly kind: typeof PROVIDER_HEALTH_ERROR_KIND.UNTIL_NOT_IN_FUTURE } | HealthConflict;
