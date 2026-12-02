import { MAX_BODY_BYTES } from '../../../src/catalog/index.js';

/** Numeric and text order disagree on these: 1 < 2 < 10 numerically, "1" < "10" < "2" as text. */
export const SPREAD = [
  1, 2, 3, 9, 10, 11, 99, 100, 101, 999, 1000, 1001, 10_000, 100_000, 1_000_000,
];

/** A JSON body just over the size cap of a record, in the canonical text form of a JSONB column. */
export const OVERSIZED_BODY = `{"pad": "${'x'.repeat(MAX_BODY_BYTES)}"}`;
