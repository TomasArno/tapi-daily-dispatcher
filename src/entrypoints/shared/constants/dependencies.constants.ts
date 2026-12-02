import { DEPENDENCY_PROBLEM, DEPENDENCY_STATUS } from '../../../shared/kernel/index.js';
import type { DependencyStatus } from '../../../shared/kernel/index.js';

/** A dependency that did not answer in time, or whose check broke its contract and threw. */
export const UNREACHABLE_STATUS: DependencyStatus = {
  status: DEPENDENCY_STATUS.DOWN,
  problem: DEPENDENCY_PROBLEM.UNREACHABLE,
  permanent: false,
};
