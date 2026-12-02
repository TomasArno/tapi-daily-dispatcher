/** Read-modify-write rounds before giving up on a health record that keeps being overwritten. */
export const MAX_TRIES = 3;

/** Why a change to a provider's health was refused. */
export const PROVIDER_HEALTH_ERROR_KIND = {
  CONFLICT: 'conflict',
  UNTIL_NOT_IN_FUTURE: 'until_not_in_future',
} as const;
