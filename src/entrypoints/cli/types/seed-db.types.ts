import type { ID_TYPE } from '../constants/seed-db.constants.js';

/** The type of the `queries.id` column. */
export type IdType = (typeof ID_TYPE)[keyof typeof ID_TYPE];

/** Overrides for tests and dev databases that do not use the production table. */
export interface InsertOptions {
  readonly sourceSchema?: string;
  /** `queries.id` type: BIGINT in the real table, TEXT in the contract-test copy. */
  readonly idType?: IdType;
  readonly batchSize?: number;
  readonly truncate?: boolean;
}
