import { DEFAULT_PRESET, PRESETS } from './scenario.constants.js';

export const USAGE = `Deterministic simulation of whole business days over the real use cases.

Usage: pnpm simulate -- [options]

  --preset <name>        ${PRESETS.map((p) => p.name).join(' | ')} | all  (default ${DEFAULT_PRESET})
  --seed <n>             seed (same seed ⇒ identical report)
  --records <n>          catalog size
  --providers <n>        number of providers
  --days <n>             business days to simulate
  --workers <n>          worker processes
  --scenario <json>      JSON merged over the preset (any Scenario field), e.g. a replayed counterexample
  --scenario-file <path> same, read from a file
  --json                 print the report as JSON
  --list                 list the presets
  --help                 this text

Exit code 1 when an invariant is violated in a scenario that expects none (or a known-limit
scenario fails to show its expected violation).`;

/** The integer flags that override scenario fields, in the order they are validated. */
export const FLAG_NAMES = ['seed', 'records', 'providers', 'days', 'workers'] as const;

/** What the command line asked for: help, the preset list, a run or an error to report. */
export const COMMAND_KIND = {
  HELP: 'help',
  LIST: 'list',
  RUN: 'run',
  ERROR: 'error',
} as const;

/** The `--preset` value that runs every preset. */
export const ALL_PRESETS = 'all';
