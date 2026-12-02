import { DEPENDENCY_STATUS } from '../../../shared/kernel/index.js';
import { DOWN_LIST_SEPARATOR } from '../constants/startup.constants.js';
import type { CheckedDependency } from '../types/dependencies.types.js';

/** True when the dependency answered as the process needs. */
export function isUp(checked: CheckedDependency): boolean {
  return checked.result.status === DEPENDENCY_STATUS.UP;
}

/** True when the dependency is down for a reason waiting cannot fix. */
export function isPermanentlyDown(checked: CheckedDependency): boolean {
  return checked.result.status === DEPENDENCY_STATUS.DOWN && checked.result.permanent;
}

/** `database:schema_behind,queue:unreachable`: the down dependencies as one log field. */
export function describeDown(checked: readonly CheckedDependency[]): string {
  return checked
    .flatMap(({ name, result }) =>
      result.status === DEPENDENCY_STATUS.DOWN ? [`${name}:${result.problem}`] : [],
    )
    .join(DOWN_LIST_SEPARATOR);
}

/** Exponential backoff for the n-th failed attempt (1-based), capped. */
export function backoffDelayMs(
  attempt: number,
  backoff: { readonly baseMs: number; readonly maxMs: number },
): number {
  return Math.min(backoff.maxMs, backoff.baseMs * 2 ** (attempt - 1));
}
