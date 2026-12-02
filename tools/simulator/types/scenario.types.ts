import type { DispatchPolicy } from '../../../src/dispatch/index.js';
import type { INVARIANTS, OUTAGE_MODE } from '../constants/scenario.constants.js';
import type { LatencyDistribution } from './rng.types.js';
import type { SKEW_KIND } from '../../../src/shared/kernel/index.js';

/** Identifier of one checked invariant, `I1` to `I6`. */
export type InvariantId = (typeof INVARIANTS)[number];

/** Relative weights of what the internal API answers (normalised, need not sum to 1). */
export interface OutcomeMix {
  readonly success: number;
  readonly badRequest: number;
  readonly unauthorized: number;
  readonly throttled: number;
  readonly serverError: number;
  readonly unavailable: number;
  readonly hang: number;
  readonly networkError: number;
}

/**
 * How one provider behaves behind the internal API. A call runs two stages ("the API runs two
 * lambdas"); gateway-level answers (401, 429, 503) only pay the first stage.
 */
export interface ProviderProfile {
  readonly stage1: LatencyDistribution;
  readonly stage2: LatencyDistribution;
  readonly mix: OutcomeMix;
  /** Retry-After sent with 429 / 503, uniform in the range. */
  readonly retryAfterMs: { readonly minMs: number; readonly maxMs: number };
}

/** How records are spread over providers: evenly, or with a Zipf-shaped hot provider. */
export type Skew =
  | { readonly kind: typeof SKEW_KIND.UNIFORM }
  | { readonly kind: typeof SKEW_KIND.ZIPF; readonly exponent: number };

/** A window of one simulated day (day 0 is the first), in minutes from the start of that day. */
export interface DayWindow {
  readonly day: number;
  readonly startMinute: number;
  readonly durationMinutes: number;
}

/** How a provider fails while an outage window is open. */
export type OutageMode = (typeof OUTAGE_MODE)[keyof typeof OUTAGE_MODE];

/** A window in which one provider answers with a failure mode instead of its usual mix. */
export interface OutageWindow extends DayWindow {
  /** Provider index (0-based; providers are sorted by record count, 0 is the largest). */
  readonly provider: number;
  readonly mode: OutageMode;
}

/** A window in which one provider answers a share of calls with 429. */
export interface ThrottleWindow extends DayWindow {
  readonly provider: number;
  /** Share of calls answered 429 while the window is open. */
  readonly probability: number;
  readonly retryAfterMs: number;
}

/** A catalog edit at a minute of a day: `count` records are deleted or moved. */
export interface CatalogChange {
  readonly day: number;
  readonly minute: number;
  readonly count: number;
}

/** Every fault the simulator can inject; zero / empty / null means none. */
export interface Faults {
  /** Per attempt: the worker dies after saving the started attempt, before calling. */
  readonly crashBeforeCall: number;
  /** Per attempt: the worker dies while the API is working on the call. */
  readonly crashDuringCall: number;
  /** Per attempt: the API answered, the worker dies before saving the outcome. */
  readonly crashAfterAnswer: number;
  /** A crashed worker is replaced after this long. */
  readonly workerRestartMs: number;
  /** Per delivery: its visibility runs out while it is still being processed (redelivery). */
  readonly visibilityExpiry: number;
  /** Per delivery: a copy is enqueued again later under a fresh dedup key (producer retry). */
  readonly duplicateDelivery: number;
  /** Per planner tick: the tick runs twice, concurrently. */
  readonly duplicateTicks: number;
  /** Planner processes ticking at the same time (≥ 1). */
  readonly planners: number;
  /** Every tick runs PumpDueRetries twice, concurrently. */
  readonly pumpTwice: boolean;
  /** Windows where no planner ticks at all; it catches up from its high-water mark afterwards. */
  readonly plannerDown: readonly DayWindow[];
  readonly outages: readonly OutageWindow[];
  readonly throttles: readonly ThrottleWindow[];
  readonly deleteRecords: readonly CatalogChange[];
  readonly moveRecords: readonly CatalogChange[];
  /**
   * An outage of provider 0 (503) from `minutesBeforeEnd` before each day boundary until
   * `minutesAfterStart` into the next day, so executions are still pending at rollover.
   */
  readonly rolloverBacklog: {
    readonly minutesBeforeEnd: number;
    readonly minutesAfterStart: number;
  } | null;
  /**
   * The worker freezes after its attempt is saved (lease held) and before the call is sent.
   * Only the known-limit scenario uses it, because it is how I1 can break by design.
   */
  readonly freeze: {
    readonly probability: number;
    readonly durationMs: number;
    readonly provider: number | null;
  } | null;
  /** Each store, lease or health operation takes this long (virtual time), which widens race windows. */
  readonly storeLatency: { readonly minMs: number; readonly maxMs: number } | null;
}

/** Deliberately broken adapters, used to prove the checkers can fail. Never in presets. */
export interface Sabotage {
  /** Delivers several messages of one group at once and ignores dedup keys. */
  readonly queueIgnoresGroups: boolean;
  /** Every lease acquisition is granted, even while another owner holds it. */
  readonly leaseAlwaysGrants: boolean;
  /** Last write wins: saves ignore the version they were read at. */
  readonly storeIgnoresVersions: boolean;
  /** The system believes each business day ends this much later than it does. */
  readonly deadlineShiftMs: number;
  /** Reconciliation cannot see open executions, so it expires nothing. */
  readonly reconcileBlind: boolean;
  /** `find` does not see finished executions, as a lagging read replica would, so duplicates look new. */
  readonly findMissesTerminal: boolean;
}

/** A complete, replayable simulation: workload, provider behaviour, faults and expectations. */
export interface Scenario {
  readonly name: string;
  readonly description: string;
  readonly seed: number;
  /** First business date simulated (YYYY-MM-DD). */
  readonly startDate: string;
  readonly businessDayOffsetMinutes: number;
  readonly days: number;
  readonly records: number;
  readonly providers: number;
  readonly skew: Skew;
  readonly profile: ProviderProfile;
  /** Per-provider multiplier on both latency stages is drawn from [1/spread, spread]. */
  readonly latencySpread: number;
  readonly providerOverrides: readonly {
    readonly provider: number;
    readonly profile: Partial<ProviderProfile>;
  }[];
  readonly workers: number;
  readonly workerMaxMessages: number;
  readonly plannerTickMs: number;
  readonly plannerPageSize: number;
  readonly reconcileDelayMs: number;
  readonly policy: Partial<DispatchPolicy>;
  readonly faults: Faults;
  readonly sabotage: Sabotage;
  readonly expect: {
    /** Invariants this scenario exists to show broken (known limits). */
    readonly violated: readonly InvariantId[];
    /** Invariants that may also break as a side effect of the expected violation. */
    readonly tolerated: readonly InvariantId[];
  };
}
