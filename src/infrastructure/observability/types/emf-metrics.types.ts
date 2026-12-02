import type { EMF_UNIT } from '../constants/emf-metrics.constants.js';

/** Where EMF lines go and under which CloudWatch namespace. */
export interface EmfMetricsOptions {
  readonly namespace?: string;
  /** One JSON line per metric; defaults to stdout. */
  readonly write?: (line: string) => void;
  /** Clock for the EMF timestamp, in epoch milliseconds; defaults to the system clock. */
  readonly now?: () => number;
}

/** CloudWatch unit of one emitted metric. */
export type EmfUnit = (typeof EMF_UNIT)[keyof typeof EMF_UNIT];
