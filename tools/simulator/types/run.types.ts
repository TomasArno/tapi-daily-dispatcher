import type { InvariantResult } from './checkers.types.js';
import type { InvariantId, Scenario } from './scenario.types.js';
import type { SimulationResult } from './simulation.types.js';

/** Whether a scenario ended as it was expected to, and why not when it did not. */
export interface Verdict {
  readonly ok: boolean;
  /** Violated although the scenario expects them to hold. */
  readonly unexpected: readonly InvariantId[];
  /** Expected to be violated (a known-limit demonstration) but held. */
  readonly notDemonstrated: readonly InvariantId[];
  /** Exceptions that escaped a simulated process (planner, reconciliation, a catalog change). */
  readonly crashedTasks: number;
}

/** A scenario run: the simulation(s), the invariants checked over them and the verdict. */
export interface ScenarioOutcome {
  readonly scenario: Scenario;
  readonly result: SimulationResult;
  /** The same seed without duplication, when I6 compares against one. */
  readonly baseline: SimulationResult | null;
  readonly invariants: readonly InvariantResult[];
  readonly verdict: Verdict;
}
