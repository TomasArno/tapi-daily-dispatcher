/** `zipf:<s>` with a positive decimal exponent; the capture group is the exponent. */
export const ZIPF_SKEW = /^zipf:(\d+(?:\.\d+)?)$/;

/** Provider used for a row only if the cumulative weights fail to place it (never in practice). */
export const UNKNOWN_PROVIDER = 'unknown';
