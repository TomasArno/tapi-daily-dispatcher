import type { Disposition } from '../../ports/execution-inbox.js';
import { DISPOSITION_KIND } from '../../constants/port-results.constants.js';

export const ACK: Disposition = { kind: DISPOSITION_KIND.ACK };

/** What a message's attempt number means against the stored execution. */
export const ATTEMPT_CHECK_KIND = {
  /** A new attempt may start (the first, or the one a retry scheduled). */
  STARTABLE: 'startable',
  REDELIVERED: 'redelivered',
  STALE: 'stale',
} as const;

/** How a message ended, used as the `outcome` tag of `dispatch.message` and in logs. The last four hold the message instead of acking it. */
export const MESSAGE_OUTCOME = {
  DUPLICATE: 'duplicate',
  STALE_MESSAGE: 'stale_message',
  RECOVERED: 'recovered',
  PARKED: 'parked',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
  ATTEMPTED: 'attempted',
  /** The attempt was open and its lease no longer covered a whole call, so nothing was sent. */
  LEASE_EXPIRING: 'lease_expiring',
  REROUTED: 'rerouted',
  LIVE_LEASE: 'live_lease',
  PROVIDER_PAUSED: 'provider_paused',
  LEASE_CONFLICT: 'lease_conflict',
  STALE_VERSION: 'stale_version',
} as const;
