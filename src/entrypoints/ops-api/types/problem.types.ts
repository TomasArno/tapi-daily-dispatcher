import type { PROBLEMS } from '../constants/problem.constants.js';

/** Stable machine-readable code of an ops API error. */
export type ProblemCode = keyof typeof PROBLEMS;

/** RFC 7807 body plus `code` and `correlationId`. */
export interface ProblemBody {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail: string;
  readonly code: ProblemCode;
  readonly correlationId: string;
}
