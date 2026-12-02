import type { PROVIDER_HEALTH_ERROR_KIND } from '../constants/update-provider-health.constants.js';

/** The health record kept changing under the caller on every retry; nothing was saved. */
export type HealthConflict = { readonly kind: typeof PROVIDER_HEALTH_ERROR_KIND.CONFLICT };
