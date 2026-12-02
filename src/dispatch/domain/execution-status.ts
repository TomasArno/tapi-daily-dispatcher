import { EXECUTION_STATUS, OPEN_STATUSES } from './constants/execution-status.constants.js';
import type {
  ExecutionStatus,
  OpenStatus,
  TerminalStatus,
} from './types/execution-status.types.js';

/** True while the execution can still change: an attempt runs or a retry waits. */
function isOpenStatus(status: ExecutionStatus): status is OpenStatus {
  return OPEN_STATUSES.some((open) => open === status);
}

/** True once the execution has reached a state it can never leave. */
export function isTerminalStatus(status: ExecutionStatus): status is TerminalStatus {
  return !isOpenStatus(status);
}

/** A fresh tally with every state at zero, ready to be incremented. */
export function emptyStatusCounts(): Record<ExecutionStatus, number> {
  return {
    [EXECUTION_STATUS.IN_PROGRESS]: 0,
    [EXECUTION_STATUS.RETRY_SCHEDULED]: 0,
    [EXECUTION_STATUS.SUCCEEDED]: 0,
    [EXECUTION_STATUS.FAILED]: 0,
    [EXECUTION_STATUS.EXHAUSTED]: 0,
    [EXECUTION_STATUS.EXPIRED]: 0,
    [EXECUTION_STATUS.CANCELLED]: 0,
  };
}
