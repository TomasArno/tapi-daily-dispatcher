import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ALL_PRESETS, COMMAND_KIND, FLAG_NAMES } from './constants/cli.constants.js';
import type { Command, FlagName } from './types/cli.types.js';
import { DEFAULT_PRESET, PRESETS } from './constants/scenario.constants.js';
import { findPreset, mergeScenario } from './scenario.js';
import type { Scenario } from './types/scenario.types.js';
import { ARGS_SEPARATOR } from '../../src/shared/kernel/index.js';

/** Message of an unknown thrown value. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Reads an integer flag. It returns the number, `undefined` when absent, or the error text when invalid. */
function integer(name: string, raw: string | undefined): number | string | undefined {
  if (raw === undefined) return undefined;

  const value = Number(raw);

  return Number.isInteger(value) ? value : `--${name} must be an integer, got "${raw}"`;
}

/**
 * Collects the integer flags that were given.
 *
 * @returns The overrides keyed by scenario field, or the error text of the first invalid flag.
 */
function integerFlags(values: Partial<Record<FlagName, string>>): {
  flags: Record<string, number>;
  error: string | null;
} {
  const read = FLAG_NAMES.map((name) => [name, integer(name, values[name])] as const);
  const invalid = read.find(([, value]) => typeof value === 'string');

  if (invalid !== undefined) return { flags: {}, error: String(invalid[1]) };

  const given = read.flatMap(([name, value]) =>
    typeof value === 'number' ? [[name, value] as const] : [],
  );

  return { flags: Object.fromEntries(given), error: null };
}

/** Reads the `--scenario` / `--scenario-file` JSON; `{}` when neither was given. */
function readOverride(file: string | undefined, inline: string | undefined): unknown {
  if (file !== undefined) return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  if (inline !== undefined) return JSON.parse(inline) as unknown;

  return {};
}

/** Parses argv (a leading `--` from `pnpm simulate -- …` is ignored). */
export function parseCommand(argv: readonly string[]): Command {
  let parsed;

  try {
    parsed = parseArgs({
      args: argv.filter((arg) => arg !== ARGS_SEPARATOR),
      options: {
        preset: { type: 'string' },
        seed: { type: 'string' },
        records: { type: 'string' },
        providers: { type: 'string' },
        days: { type: 'string' },
        workers: { type: 'string' },
        scenario: { type: 'string' },
        'scenario-file': { type: 'string' },
        json: { type: 'boolean', default: false },
        list: { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
      },
      strict: true,
      allowPositionals: false,
    });
  } catch (error) {
    return { kind: COMMAND_KIND.ERROR, message: messageOf(error) };
  }

  const { values } = parsed;

  if (values.help) return { kind: COMMAND_KIND.HELP };
  if (values.list) return { kind: COMMAND_KIND.LIST };

  const presetName = values.preset ?? DEFAULT_PRESET;
  const bases =
    presetName === ALL_PRESETS
      ? [...PRESETS]
      : [findPreset(presetName)].filter((p) => p !== undefined);

  if (bases.length === 0)
    return { kind: COMMAND_KIND.ERROR, message: `unknown preset "${presetName}" (try --list)` };

  const { flags, error } = integerFlags(values);

  if (error !== null) return { kind: COMMAND_KIND.ERROR, message: error };

  let override: unknown;

  try {
    override = readOverride(values['scenario-file'], values.scenario);
  } catch (readError) {
    return {
      kind: COMMAND_KIND.ERROR,
      message: `cannot read the scenario JSON: ${messageOf(readError)}`,
    };
  }

  const scenarios: Scenario[] = [];

  for (const base of bases) {
    const fromJson = mergeScenario(base, override);

    if (!fromJson.ok) return { kind: COMMAND_KIND.ERROR, message: fromJson.problems.join('; ') };

    const merged = mergeScenario(fromJson.scenario, flags);

    if (!merged.ok) return { kind: COMMAND_KIND.ERROR, message: merged.problems.join('; ') };

    scenarios.push(merged.scenario);
  }

  return { kind: COMMAND_KIND.RUN, scenarios, json: values.json };
}
