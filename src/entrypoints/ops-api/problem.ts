import { PROBLEMS } from './constants/problem.constants.js';
import type { ProblemBody, ProblemCode } from './types/problem.types.js';

/** An error with a stable code that the ops API answers as an RFC 7807 problem. */
export class ApiProblem extends Error {
  constructor(
    readonly code: ProblemCode,
    readonly detail: string = PROBLEMS[code].detail,
    readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super(detail);
  }

  /** The HTTP status of the problem's code. */
  get status(): number {
    return PROBLEMS[this.code].status;
  }
}

/** Builds the RFC 7807 body for a problem; `type` is a URN derived from the code. */
export function problemBody(code: ProblemCode, detail: string, correlationId: string): ProblemBody {
  const { status, title } = PROBLEMS[code];

  return {
    type: `urn:tapi-dispatcher:problem:${code.toLowerCase().replaceAll('_', '-')}`,
    title,
    status,
    detail,
    code,
    correlationId,
  };
}
