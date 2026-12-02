import { SKEW_KIND } from '../../../src/shared/kernel/index.js';
import { DISTRIBUTION_KIND } from './rng.constants.js';
import type { LatencyDistribution } from '../types/rng.types.js';
import type {
  Faults,
  OutcomeMix,
  ProviderProfile,
  Sabotage,
  Scenario,
} from '../types/scenario.types.js';

/** How a provider fails while one of its outage windows is open. */
export const OUTAGE_MODE = {
  UNAVAILABLE: 'unavailable',
  NETWORK_ERROR: 'network_error',
  HANG: 'hang',
} as const;

/** The invariants of the spec (§3) that the checkers evaluate. */
export const INVARIANTS = ['I1', 'I2', 'I3', 'I4', 'I5', 'I6'] as const;

/** A fault set with nothing injected: the starting point every preset spreads over. */
export const NO_FAULTS: Faults = {
  crashBeforeCall: 0,
  crashDuringCall: 0,
  crashAfterAnswer: 0,
  workerRestartMs: 10_000,
  visibilityExpiry: 0,
  duplicateDelivery: 0,
  duplicateTicks: 0,
  planners: 1,
  pumpTwice: false,
  plannerDown: [],
  outages: [],
  throttles: [],
  deleteRecords: [],
  moveRecords: [],
  rolloverBacklog: null,
  freeze: null,
  storeLatency: null,
};

/** Every adapter behaves correctly; nothing is sabotaged. */
export const NO_SABOTAGE: Sabotage = {
  queueIgnoresGroups: false,
  leaseAlwaysGrants: false,
  storeIgnoresVersions: false,
  deadlineShiftMs: 0,
  reconcileBlind: false,
  findMissesTerminal: false,
};

/** A realistic provider: log-normal latency, 93% success, a thin tail of every failure kind. */
export const DEFAULT_PROFILE: ProviderProfile = {
  stage1: { kind: DISTRIBUTION_KIND.LOGNORMAL, medianMs: 250, sigma: 0.5 },
  stage2: { kind: DISTRIBUTION_KIND.LOGNORMAL, medianMs: 450, sigma: 0.7 },
  mix: {
    success: 0.93,
    badRequest: 0.02,
    unauthorized: 0.002,
    throttled: 0.01,
    serverError: 0.02,
    unavailable: 0.008,
    hang: 0.004,
    networkError: 0.006,
  },
  retryAfterMs: { minMs: 5_000, maxMs: 60_000 },
};

/** The steady scenario; every other preset is this one plus overrides. */
export const BASE: Scenario = {
  name: 'steady',
  description: 'A normal day: realistic latency and error mix, no injected faults.',
  seed: 1,
  startDate: '2026-01-05',
  businessDayOffsetMinutes: 0,
  days: 1,
  records: 2_000,
  providers: 10,
  skew: { kind: SKEW_KIND.UNIFORM },
  profile: DEFAULT_PROFILE,
  latencySpread: 2,
  providerOverrides: [],
  workers: 4,
  workerMaxMessages: 10,
  plannerTickMs: 15_000,
  plannerPageSize: 500,
  reconcileDelayMs: 10 * 60_000,
  policy: {},
  faults: NO_FAULTS,
  sabotage: NO_SABOTAGE,
  expect: { violated: [], tolerated: [] },
};

/** Only answers that do not depend on time, so a duplicated message can be compared (I6). */
export const KEYED_MIX: OutcomeMix = { ...DEFAULT_PROFILE.mix, hang: 0, unauthorized: 0 };

/** The named scenarios `--preset` accepts, `steady` first. */
export const PRESETS: readonly Scenario[] = [
  BASE,
  {
    ...BASE,
    name: 'chaos',
    description:
      'Every fault at once over two days: crashes at the three points, visibility redelivery, ' +
      'duplicated / concurrent / missed planner ticks, pump twice, an outage, throttling, ' +
      'deletions, provider moves, a backlog across midnight and slow stores. Expects no violation.',
    days: 2,
    faults: {
      ...NO_FAULTS,
      crashBeforeCall: 0.004,
      crashDuringCall: 0.004,
      crashAfterAnswer: 0.004,
      visibilityExpiry: 0.01,
      duplicateDelivery: 0.01,
      duplicateTicks: 0.05,
      planners: 2,
      pumpTwice: true,
      plannerDown: [{ day: 0, startMinute: 600, durationMinutes: 45 }],
      outages: [
        { day: 0, provider: 1, startMinute: 300, durationMinutes: 120, mode: OUTAGE_MODE.HANG },
      ],
      throttles: [
        {
          day: 1,
          provider: 2,
          startMinute: 480,
          durationMinutes: 180,
          probability: 0.6,
          retryAfterMs: 90_000,
        },
      ],
      deleteRecords: [{ day: 0, minute: 720, count: 20 }],
      moveRecords: [{ day: 0, minute: 900, count: 20 }],
      rolloverBacklog: { minutesBeforeEnd: 60, minutesAfterStart: 20 },
      storeLatency: { minMs: 1, maxMs: 40 },
    },
  },
  {
    ...BASE,
    name: 'duplicates',
    description:
      'Only duplication: redelivery while the call runs, re-sent copies, duplicated and ' +
      'concurrent planner ticks, the retry pump twice. Compared with the same seed without them (I6).',
    profile: { ...DEFAULT_PROFILE, mix: KEYED_MIX },
    faults: {
      ...NO_FAULTS,
      visibilityExpiry: 0.05,
      duplicateDelivery: 0.05,
      duplicateTicks: 0.3,
      planners: 3,
      pumpTwice: true,
      storeLatency: { minMs: 1, maxMs: 25 },
    },
  },
  {
    ...BASE,
    name: 'crashes',
    description:
      'Workers die before the call, during it and after the answer, plus visibility redelivery: ' +
      'recovery goes through redelivery, the lease and RecoverStuckExecutions.',
    faults: {
      ...NO_FAULTS,
      crashBeforeCall: 0.01,
      crashDuringCall: 0.01,
      crashAfterAnswer: 0.01,
      visibilityExpiry: 0.02,
      storeLatency: { minMs: 1, maxMs: 20 },
    },
  },
  {
    ...BASE,
    name: 'outage',
    description:
      'Provider 0 down for 3 h (503), provider 1 hanging for 1 h, provider 2 throttled for 4 h, ' +
      'the planner down for 1 h, and a backlog across midnight on a two-day run.',
    days: 2,
    faults: {
      ...NO_FAULTS,
      outages: [
        {
          day: 0,
          provider: 0,
          startMinute: 360,
          durationMinutes: 180,
          mode: OUTAGE_MODE.UNAVAILABLE,
        },
        { day: 0, provider: 1, startMinute: 600, durationMinutes: 60, mode: OUTAGE_MODE.HANG },
        {
          day: 1,
          provider: 3,
          startMinute: 200,
          durationMinutes: 90,
          mode: OUTAGE_MODE.NETWORK_ERROR,
        },
      ],
      throttles: [
        {
          day: 0,
          provider: 2,
          startMinute: 720,
          durationMinutes: 240,
          probability: 0.8,
          retryAfterMs: 120_000,
        },
      ],
      plannerDown: [{ day: 1, startMinute: 100, durationMinutes: 60 }],
      rolloverBacklog: { minutesBeforeEnd: 90, minutesAfterStart: 30 },
    },
  },
  {
    ...BASE,
    name: 'hot-provider',
    description:
      'Zipf-skewed catalog (s = 1.3) with slow providers: the biggest one runs near its daily ' +
      'capacity, so queue lag grows during the day. The constraint `feasibility` computes.',
    records: 6_000,
    providers: 8,
    skew: { kind: SKEW_KIND.ZIPF, exponent: 1.3 },
    profile: {
      ...DEFAULT_PROFILE,
      stage1: { kind: DISTRIBUTION_KIND.LOGNORMAL, medianMs: 1_500, sigma: 0.4 },
      stage2: { kind: DISTRIBUTION_KIND.LOGNORMAL, medianMs: 3_500, sigma: 0.5 },
    },
    latencySpread: 1,
  },
  {
    ...BASE,
    name: 'known-limit-freeze',
    description:
      'Known limit of I1 (spec §3): a worker freezes after its attempt is saved, holding the ' +
      'lease, for longer than the lease and the message visibility (both 45 s here). Redelivery ' +
      'recovers the attempt, the provider moves on, the frozen worker then sends anyway. ' +
      'The expected result IS an I1 violation.',
    records: 600,
    providers: 1,
    profile: {
      ...DEFAULT_PROFILE,
      stage1: { kind: DISTRIBUTION_KIND.UNIFORM, minMs: 8_000, maxMs: 12_000 },
      stage2: { kind: DISTRIBUTION_KIND.UNIFORM, minMs: 10_000, maxMs: 16_000 },
      mix: { ...DEFAULT_PROFILE.mix, hang: 0 },
    },
    latencySpread: 1,
    policy: { queueVisibilityTimeoutMs: 45_000, leaseTtlMs: 45_000, requestTimeoutMs: 30_000 },
    faults: {
      ...NO_FAULTS,
      freeze: { probability: 0.02, durationMs: 60_000, provider: 0 },
    },
    expect: { violated: ['I1'], tolerated: ['I3'] },
  },
];

export const DEFAULT_PRESET = 'chaos';

/** Which parameters each latency distribution kind needs, for validating JSON overrides. */
export const DISTRIBUTION_FIELDS: Record<LatencyDistribution['kind'], readonly string[]> = {
  [DISTRIBUTION_KIND.FIXED]: ['ms'],
  [DISTRIBUTION_KIND.UNIFORM]: ['minMs', 'maxMs'],
  [DISTRIBUTION_KIND.LOGNORMAL]: ['medianMs', 'sigma'],
};
