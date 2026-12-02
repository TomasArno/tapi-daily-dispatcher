/** Backoff after unexpected errors when the options give none. Starts at 0.5 s and doubles up to 30 s. */
export const DEFAULT_BACKOFF = { baseMs: 500, maxMs: 30_000 };
