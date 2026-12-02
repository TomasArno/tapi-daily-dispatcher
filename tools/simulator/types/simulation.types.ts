import type { DispatchPolicy } from '../../../src/dispatch/index.js';
import type {
  BusinessCalendar,
  BusinessDate,
  ProviderId,
} from '../../../src/shared/kernel/index.js';
import type { Observations } from '../observe.js';
import type { Scenario } from './scenario.types.js';
import type { TaskFailure } from './scheduler.types.js';
import type { TallyLogger, TallyMetrics } from '../telemetry.js';

/** One generated provider: its position (0 = largest), record count and latency multiplier. */
export interface ProviderInfo {
  readonly id: ProviderId;
  readonly index: number;
  readonly records: number;
  readonly latencyScale: number;
}

/** Everything a finished simulation hands to the checkers and the report. */
export interface SimulationResult {
  readonly scenario: Scenario;
  readonly policy: DispatchPolicy;
  /** The real calendar (the checkers' one, never the system's possibly sabotaged copy). */
  readonly calendar: BusinessCalendar;
  readonly dates: readonly BusinessDate[];
  readonly providers: readonly ProviderInfo[];
  readonly observations: Observations;
  readonly faults: Record<string, number>;
  readonly logger: TallyLogger;
  readonly metrics: TallyMetrics;
  readonly deadLetters: number;
  readonly pendingMessages: number;
  readonly taskFailures: readonly TaskFailure[];
  readonly timersFired: number;
  readonly endedAt: number;
}
