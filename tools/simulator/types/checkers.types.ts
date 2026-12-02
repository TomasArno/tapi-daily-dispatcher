import type { ExecutionStatus } from '../../../src/dispatch/index.js';
import type { CHECK_STATUS } from '../constants/checkers.constants.js';
import type { InvariantId } from './scenario.types.js';

/** Outcome of one invariant check. */
export type CheckStatus = (typeof CHECK_STATUS)[keyof typeof CHECK_STATUS];

/** What one checker found: how much it looked at and the first violations it saw. */
export interface InvariantResult {
  readonly id: InvariantId;
  readonly title: string;
  readonly status: CheckStatus;
  /** How many things were checked (calls, executions, records…). */
  readonly checked: number;
  readonly violations: number;
  /** The first few violations, human readable. */
  readonly samples: readonly string[];
  readonly note?: string;
}

/** Final state of one execution, as compared by I6. */
export interface FinalState {
  readonly status: ExecutionStatus;
  readonly attemptsStarted: number;
  readonly httpStatus: number | null;
  readonly calls: number;
  /** Last activity (save or call), to tell timing noise near the deadline from real changes. */
  readonly lastActivity: number;
  readonly deadline: number;
}
