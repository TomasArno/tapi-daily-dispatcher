import { describe, expect, it } from 'vitest';
import type { InvariantResult } from './types/checkers.types.js';
import { parseCommand } from './cli.js';
import { buildReport, formatReport } from './report.js';
import { runScenario } from './run.js';
import { NO_FAULTS, NO_SABOTAGE } from './constants/scenario.constants.js';
import { findPreset } from './scenario.js';
import type { Faults, InvariantId, Sabotage, Scenario } from './types/scenario.types.js';
import { generateCatalog } from './simulation.js';

function preset(name: string): Scenario {
  const found = findPreset(name);

  if (found === undefined) throw new Error(`no preset ${name}`);

  return found;
}

const SMALL: Scenario = { ...preset('steady'), records: 200, providers: 2 };

function small(
  faults: Partial<Faults> = {},
  sabotage: Partial<Sabotage> = {},
  rest: Partial<Scenario> = {},
): Scenario {
  return {
    ...SMALL,
    ...rest,
    faults: { ...NO_FAULTS, ...faults },
    sabotage: { ...NO_SABOTAGE, ...sabotage },
  };
}

const statusOf = (invariants: readonly InvariantResult[], id: InvariantId): string =>
  invariants.find((invariant) => invariant.id === id)?.status ?? 'missing';

const failing = (invariants: readonly InvariantResult[]): InvariantId[] =>
  invariants.filter((invariant) => invariant.status === 'fail').map((invariant) => invariant.id);

/** A provider that cannot keep up: messages are still queued when the day ends. */
const SATURATED: Partial<Scenario> = {
  records: 3_200,
  providers: 1,
  latencySpread: 1,
  profile: {
    ...SMALL.profile,
    stage1: { kind: 'fixed', ms: 14_000 },
    stage2: { kind: 'fixed', ms: 14_000 },
  },
};

describe('simulator', () => {
  it('gives a byte-identical report for the same seed', async () => {
    const scenario = small({ crashDuringCall: 0.02, visibilityExpiry: 0.05, duplicateTicks: 0.2 });
    const first = JSON.stringify(buildReport(await runScenario(scenario)));
    const second = JSON.stringify(buildReport(await runScenario(scenario)));

    expect(second).toBe(first);
    const other = JSON.stringify(buildReport(await runScenario({ ...scenario, seed: 2 })));

    expect(other).not.toBe(first);
  });

  it('a clean small day holds every invariant and finishes every record', async () => {
    const outcome = await runScenario(SMALL);

    expect(failing(outcome.invariants)).toEqual([]);
    expect(outcome.verdict.ok).toBe(true);
    const report = buildReport(outcome);

    expect(report.days[0]).toMatchObject({ catalogRecords: 200, missing: 0, completionRate: 1 });
    expect(formatReport(report)).toContain('RESULT ok: every invariant held');
  });

  it('makes provider 0 the largest under zipf skew', () => {
    const { providers, records } = generateCatalog({
      ...SMALL,
      records: 1_000,
      providers: 5,
      skew: { kind: 'zipf', exponent: 1.2 },
    });

    expect(records).toHaveLength(1_000);
    const counts = providers.map((p) => p.records);

    expect(counts.reduce((a, b) => a + b, 0)).toBe(1_000);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    expect(counts[0]).toBeGreaterThan(3 * (counts[4] ?? 0));
  });

  it('compares a duplicated run with the same seed without duplication (I6)', async () => {
    const outcome = await runScenario({ ...preset('duplicates'), records: 200, providers: 2 });

    expect(outcome.baseline).not.toBeNull();
    expect(statusOf(outcome.invariants, 'I6')).toBe('pass');
    expect(failing(outcome.invariants)).toEqual([]);
  });

  it('shows the known limit of I1 as an expected violation, not a failure', async () => {
    const outcome = await runScenario(preset('known-limit-freeze'));

    expect(statusOf(outcome.invariants, 'I1')).toBe('fail');
    expect(outcome.verdict).toMatchObject({ ok: true, unexpected: [] });
    expect(formatReport(buildReport(outcome))).toContain('known limit demonstrated');
  });
});

/**
 * Each test breaks one barrier on purpose and
 * shows the checker catches it, next to a control run that differs only by the sabotage.
 */
describe('checkers fail on deliberately broken runs', () => {
  it('I1: a queue without group blocking plus a lease that always grants', async () => {
    const broken = await runScenario(
      small({}, { queueIgnoresGroups: true, leaseAlwaysGrants: true }),
    );

    expect(statusOf(broken.invariants, 'I1')).toBe('fail');
    expect(broken.verdict.ok).toBe(false);
    expect(statusOf((await runScenario(small())).invariants, 'I1')).toBe('pass');
  });

  it('I1: either barrier alone is enough', async () => {
    const leaseOnly = await runScenario(small({}, { queueIgnoresGroups: true }));
    const groupOnly = await runScenario(small({}, { leaseAlwaysGrants: true }));

    expect(statusOf(leaseOnly.invariants, 'I1')).toBe('pass');
    expect(statusOf(groupOnly.invariants, 'I1')).toBe('pass');
  });

  it('I2, I3 and I6: duplicates against a store without version checks', async () => {
    const sabotage = { storeIgnoresVersions: true, findMissesTerminal: true };
    const mix = { ...SMALL.profile.mix, hang: 0, unauthorized: 0 };
    const rest = { profile: { ...SMALL.profile, mix } };
    const broken = await runScenario(small({ duplicateDelivery: 0.3 }, sabotage, rest));

    expect(failing(broken.invariants)).toEqual(expect.arrayContaining(['I2', 'I3', 'I6']));
    const control = await runScenario(small({ duplicateDelivery: 0.3 }, {}, rest));

    expect(failing(control.invariants)).toEqual([]);
  });

  // Two saturated runs take about 3 s, and over 5 s on a loaded machine: an explicit budget keeps
  // the test from failing on machine load instead of on behaviour.
  it('I4: a system that believes the day ends an hour later', async () => {
    const broken = await runScenario(small({}, { deadlineShiftMs: 3_600_000 }, SATURATED));

    expect(statusOf(broken.invariants, 'I4')).toBe('fail');
    const control = await runScenario(small({}, {}, SATURATED));

    expect(statusOf(control.invariants, 'I4')).toBe('pass');
  }, 15_000);

  it('I5: a reconciliation that cannot see open executions', async () => {
    const hangAtNight = {
      outages: [
        { day: 0, provider: 0, startMinute: 1_260, durationMinutes: 200, mode: 'hang' as const },
      ],
    };
    const rest = { reconcileDelayMs: 0 };
    const broken = await runScenario(small(hangAtNight, { reconcileBlind: true }, rest));

    expect(statusOf(broken.invariants, 'I5')).toBe('fail');
    const control = await runScenario(small(hangAtNight, {}, rest));

    expect(statusOf(control.invariants, 'I5')).toBe('pass');
  });
});

describe('simulate CLI arguments', () => {
  it('runs the default preset when called bare, ignoring the `--` pnpm passes', () => {
    const command = parseCommand(['--']);

    expect(command.kind).toBe('run');
    if (command.kind === 'run') expect(command.scenarios.map((s) => s.name)).toEqual(['chaos']);
  });

  it('applies flags and a JSON override over the preset', () => {
    const command = parseCommand([
      '--preset',
      'steady',
      '--seed',
      '7',
      '--records',
      '50',
      '--scenario',
      '{"faults":{"pumpTwice":true},"policy":{"maxAttempts":3}}',
      '--json',
    ]);

    expect(command.kind).toBe('run');
    if (command.kind !== 'run') return;

    expect(command.json).toBe(true);
    expect(command.scenarios[0]).toMatchObject({
      name: 'steady',
      seed: 7,
      records: 50,
      faults: { pumpTwice: true },
      policy: { maxAttempts: 3 },
    });
  });

  it('rejects unknown presets, unknown fields and wrong types', () => {
    expect(parseCommand(['--preset', 'nope']).kind).toBe('error');
    expect(parseCommand(['--scenario', '{"recordz":1}']).kind).toBe('error');
    expect(parseCommand(['--scenario', '{"records":"many"}']).kind).toBe('error');
    expect(parseCommand(['--records', '1.5']).kind).toBe('error');
    expect(parseCommand(['--bogus']).kind).toBe('error');
  });

  it('expands --preset all to every preset', () => {
    const command = parseCommand(['--preset', 'all']);

    expect(command.kind === 'run' && command.scenarios.length).toBeGreaterThan(5);
  });
});
