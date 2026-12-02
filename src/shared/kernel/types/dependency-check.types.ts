import type {
  DEPENDENCY_PROBLEM,
  DEPENDENCY_STATUS,
} from '../constants/dependency-check.constants.js';

/** Why a dependency is down. */
export type DependencyProblem = (typeof DEPENDENCY_PROBLEM)[keyof typeof DEPENDENCY_PROBLEM];

/**
 * What one check of a dependency found. A down dependency says why and whether waiting can fix
 * it, so start-up retries only what may recover.
 */
export type DependencyStatus =
  | { readonly status: typeof DEPENDENCY_STATUS.UP }
  | {
      readonly status: typeof DEPENDENCY_STATUS.DOWN;
      readonly problem: DependencyProblem;
      readonly permanent: boolean;
    };
