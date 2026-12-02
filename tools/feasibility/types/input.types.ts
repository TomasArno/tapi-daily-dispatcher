import type { ProviderLoad } from './capacity.types.js';

/** The result of reading an input file: the loads, or every problem found in it. */
export type Parsed = { ok: true; loads: ProviderLoad[] } | { ok: false; problems: string[] };
