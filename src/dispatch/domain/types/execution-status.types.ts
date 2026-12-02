import type { EXECUTION_STATUSES, OPEN_STATUSES } from '../constants/execution-status.constants.js';

/** One state of the execution state machine. */
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

/** States an execution can still leave: an attempt is running or a retry is waiting. */
export type OpenStatus = (typeof OPEN_STATUSES)[number];

/** Final states: once reached, an execution is never reopened. */
export type TerminalStatus = Exclude<ExecutionStatus, OpenStatus>;

/** How many executions sit in each state. */
export type StatusCounts = Readonly<Record<ExecutionStatus, number>>;
