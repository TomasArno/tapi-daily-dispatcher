import type { ParseArgsOptionsConfig } from 'node:util';
import { DEFAULT_OPTIONS } from './capacity.constants.js';

/** What the command line asked for: help, a run of a plan, or an error to report. */
export const COMMAND_KIND = {
  HELP: 'help',
  RUN: 'run',
  ERROR: 'error',
} as const;

/** Where the loads of a plan come from: an input file or a generated catalog. */
export const SOURCE_KIND = {
  FILE: 'file',
  GENERATED: 'generated',
} as const;

export const USAGE = `Capacity of one-call-in-flight-per-provider: a provider with K records and mean call time
L seconds needs K × L ≤ 86 400 s a day, kept under a utilisation target for retries and jitter.

Usage: pnpm feasibility -- [options]

Input (one of):
  --input <file>          CSV (header provider,records,p50LatencyMs,p95LatencyMs) or JSON array
                          of the same objects. p95 may be empty: then mean = p50.
  --records <n>           generate: total records (default 1000000)
  --providers <n>         generate: number of providers (default 50)
  --skew <s>              generate: uniform | zipf:<exponent> (default uniform)
  --latency-ms <ms>       generate: p50 call latency (default 800)
  --p95-ms <ms>           generate: p95 call latency (default = p50; the mean assumes a lognormal)

Model:
  --target <u>            utilisation target in (0, 1] (default ${DEFAULT_OPTIONS.utilisationTarget})
  --overhead-ms <ms>      time the provider's lane stays busy per call outside the API, from
                          receiving the message to deleting it: queue and database round trips
                          (default ${DEFAULT_OPTIONS.overheadMs})
  --calls-per-record <x>  1 + expected retries per record (default 1)
  --scale <n>             also assess the same providers with n times the records

Output:
  --top <n>               only the n most loaded providers in the table
  --json                  machine-readable output
  --help                  this text

Verdicts: fits (utilisation ≤ target), tight (≤ 1), DOES NOT FIT (> 1). "min conc" is the smallest
per-provider concurrency that would bring the provider under the target; "capacity@1" is how many
records it can take at concurrency 1.`;

/** Options accepted by `parseArgs`; every value arrives as text and is validated afterwards. */
export const ARG_OPTIONS = {
  input: { type: 'string' },
  records: { type: 'string' },
  providers: { type: 'string' },
  skew: { type: 'string' },
  'latency-ms': { type: 'string' },
  'p95-ms': { type: 'string' },
  target: { type: 'string' },
  'overhead-ms': { type: 'string' },
  'calls-per-record': { type: 'string' },
  scale: { type: 'string' },
  top: { type: 'string' },
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', default: false },
} as const satisfies ParseArgsOptionsConfig;
