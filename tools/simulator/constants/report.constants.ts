/** Minimum width of a status column in the days table. */
export const STATUS_COLUMN_MIN_WIDTH = 9;

/** Metric key of a processed message, capturing its disposition (`outcome=...`). */
export const DISPOSITION_KEY = /^dispatch\.message\{outcome=([a-z_]+)\}$/;

/** Marker printed before each invariant according to its result. */
export const MARKS = { pass: 'ok  ', fail: 'FAIL', not_applicable: 'n/a ' } as const;
