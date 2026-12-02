/** Columns of an input file; p95LatencyMs is the only one that may be left empty. */
export const FIELDS = ['provider', 'records', 'p50LatencyMs', 'p95LatencyMs'] as const;

/** The numeric columns, in the order they are validated. */
export const NUMERIC_FIELDS = ['records', 'p50LatencyMs', 'p95LatencyMs'] as const;

/** The one numeric column a row may leave empty: p95 then defaults from p50. */
export const OPTIONAL_NUMERIC_FIELD = 'p95LatencyMs';
