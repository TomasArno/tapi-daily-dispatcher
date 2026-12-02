import { parseArgs } from 'node:util';
import { generateLoads, parseSkew } from './capacity.js';
import { DEFAULT_OPTIONS } from './constants/capacity.constants.js';
import { ARG_OPTIONS, COMMAND_KIND, SOURCE_KIND } from './constants/cli.constants.js';
import type { Command, Plan } from './types/cli.types.js';
import { SKEW_KIND, ARGS_SEPARATOR } from '../../src/shared/kernel/index.js';

/**
 * Validates a numeric option: the fallback when it is absent, the number when it passes `check`,
 * or the error message to show when it does not.
 */
function number(
  name: string,
  raw: string | undefined,
  fallback: number,
  check: (n: number) => boolean,
): number | string {
  if (raw === undefined) return fallback;

  const value = Number(raw);

  return Number.isFinite(value) && check(value) ? value : `--${name}: invalid value "${raw}"`;
}

/** Turns the command-line arguments into a help request, a plan to run, or an error message. */
export function parseCommand(argv: readonly string[]): Command {
  let values;

  try {
    ({ values } = parseArgs({
      args: argv.filter((arg) => arg !== ARGS_SEPARATOR),
      options: ARG_OPTIONS,
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return {
      kind: COMMAND_KIND.ERROR,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  if (values.help) return { kind: COMMAND_KIND.HELP };

  /** True for integers of one and above. */
  const positiveInt = (n: number): boolean => Number.isInteger(n) && n > 0;
  /** True for zero and above. */
  const nonNegative = (n: number): boolean => n >= 0;
  const parsed = {
    records: number('records', values.records, 1_000_000, (n) => Number.isInteger(n) && n >= 0),
    providers: number('providers', values.providers, 50, positiveInt),
    latency: number('latency-ms', values['latency-ms'], 800, nonNegative),
    target: number(
      'target',
      values.target,
      DEFAULT_OPTIONS.utilisationTarget,
      (n) => n > 0 && n <= 1,
    ),
    overhead: number('overhead-ms', values['overhead-ms'], DEFAULT_OPTIONS.overheadMs, nonNegative),
    calls: number('calls-per-record', values['calls-per-record'], 1, (n) => n >= 1),
    scale: number('scale', values.scale, 1, (n) => n > 0),
    top: number('top', values.top, 0, positiveInt),
  };
  const invalid = Object.values(parsed).find((value) => typeof value === 'string');

  if (invalid !== undefined) return { kind: COMMAND_KIND.ERROR, message: invalid };

  /** Reads a validated numeric option; the error strings were already ruled out above. */
  const get = (key: keyof typeof parsed): number => {
    const value = parsed[key];

    return typeof value === 'number' ? value : 0;
  };

  const p95 = number('p95-ms', values['p95-ms'], get('latency'), (n) => n >= get('latency'));

  if (typeof p95 === 'string')
    return { kind: COMMAND_KIND.ERROR, message: `${p95} (must be ≥ --latency-ms)` };

  const skew = parseSkew(values.skew ?? SKEW_KIND.UNIFORM);

  if (skew === null)
    return { kind: COMMAND_KIND.ERROR, message: `--skew must be uniform or zipf:<exponent>` };

  if (
    values.input !== undefined &&
    (values.records !== undefined || values.providers !== undefined)
  ) {
    return {
      kind: COMMAND_KIND.ERROR,
      message: '--input cannot be combined with --records / --providers',
    };
  }

  const source: Plan['source'] =
    values.input !== undefined
      ? { kind: SOURCE_KIND.FILE, file: values.input }
      : {
          kind: SOURCE_KIND.GENERATED,
          loads: generateLoads({
            records: get('records'),
            providers: get('providers'),
            skew,
            p50LatencyMs: get('latency'),
            p95LatencyMs: p95,
          }),
        };

  return {
    kind: COMMAND_KIND.RUN,
    plan: {
      source,
      options: {
        ...DEFAULT_OPTIONS,
        utilisationTarget: get('target'),
        overheadMs: get('overhead'),
        callsPerRecord: get('calls'),
      },
      scale: values.scale === undefined ? null : get('scale'),
      top: values.top === undefined ? null : get('top'),
      json: values.json,
    },
  };
}
