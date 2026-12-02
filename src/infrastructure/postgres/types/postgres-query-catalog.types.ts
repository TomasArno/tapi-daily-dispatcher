import type { Logger } from '../../../shared/kernel/index.js';

/** Which table to read and where to report skipped rows. */
export interface PostgresCatalogOptions {
  /** Schema of the source table; production reads `public.queries`. */
  readonly sourceSchema?: string;
  /** Receives one warning per skipped row (its id and which column failed, never values). */
  readonly logger?: Logger;
}
