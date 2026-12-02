import { readFileSync } from 'node:fs';
import { assess, scaleLoads } from './capacity.js';
import type { ProviderLoad } from './types/capacity.types.js';
import { SOURCE_KIND } from './constants/cli.constants.js';
import type { Plan } from './types/cli.types.js';
import { formatAssessment } from './format.js';
import { parseInput } from './input.js';

/** Describes a thrown value as text. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Gets the loads a plan asks for: the generated ones, or the contents of the input file. Reports
 * an unreadable or invalid file on stderr and returns null.
 */
function readLoads(source: Plan['source']): ProviderLoad[] | null {
  if (source.kind === SOURCE_KIND.GENERATED) return source.loads;

  const { file } = source;
  let text: string;

  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    console.error(`feasibility: cannot read ${file}: ${messageOf(error)}`);

    return null;
  }

  const parsed = parseInput(file, text);

  if (!parsed.ok) {
    console.error(`feasibility: ${file}\n  ${parsed.problems.join('\n  ')}`);

    return null;
  }

  return parsed.loads;
}

/** Assesses the plan's loads (and the scaled ones, if asked) and prints the report. */
export function runPlan(plan: Plan): number {
  const loads = readLoads(plan.source);

  if (loads === null) return 2;

  const current = assess(loads, plan.options);
  const scaled = plan.scale === null ? null : assess(scaleLoads(loads, plan.scale), plan.options);

  if (plan.json) {
    console.log(
      JSON.stringify(
        { current, ...(scaled === null ? {} : { scale: plan.scale, scaled }) },
        null,
        2,
      ),
    );

    return 0;
  }

  console.log(formatAssessment('current', current, plan.top));
  if (scaled !== null) console.log(`\n${formatAssessment(`×${plan.scale}`, scaled, plan.top)}`);

  return 0;
}
