import { DEPENDENCY_PROBLEM } from '../../../shared/kernel/index.js';
import type { DependencyProblem } from '../../../shared/kernel/index.js';

export const SCHEMA_MIGRATIONS_TABLE = 'schema_migrations';

/**
 * SQLSTATE codes that waiting will not fix, and what each means for the process. Any other error
 * (refused, reset, timed out, too many connections) counts as unreachable and transient.
 */
export const PERMANENT_SQLSTATE: Readonly<Record<string, DependencyProblem>> = {
  /** invalid_password */
  '28P01': DEPENDENCY_PROBLEM.ACCESS_DENIED,
  /** invalid_authorization_specification (no such role, or pg_hba rejects it) */
  '28000': DEPENDENCY_PROBLEM.ACCESS_DENIED,
  /** invalid_catalog_name (the database in the URL does not exist) */
  '3D000': DEPENDENCY_PROBLEM.ACCESS_DENIED,
  /** insufficient_privilege */
  '42501': DEPENDENCY_PROBLEM.ACCESS_DENIED,
  /** invalid_schema_name (the migrator never ran against this database) */
  '3F000': DEPENDENCY_PROBLEM.SCHEMA_BEHIND,
  /** undefined_table (same, the schema exists but holds no migration history) */
  '42P01': DEPENDENCY_PROBLEM.SCHEMA_BEHIND,
};
