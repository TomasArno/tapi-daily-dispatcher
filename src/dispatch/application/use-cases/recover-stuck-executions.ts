import { METRIC } from '../../../shared/kernel/index.js';
import type { Execution } from '../../domain/execution.js';
import { SAVE_RESULT_KIND } from '../constants/port-results.constants.js';
import { coolInterruptedProvider } from './cool-interrupted-provider.js';
import { retryScheduleFor } from './retry-schedule.js';
import type { RecoverStuckExecutionsDeps } from './types/recover-stuck-executions.types.js';

/** Spec §7.5: covers attempts whose message ended in the dead-letter queue. */
export class RecoverStuckExecutions {
  constructor(private readonly deps: RecoverStuckExecutionsDeps) {}

  /** Turns each stuck attempt into an interrupted one and returns how many were recovered. */
  async execute(): Promise<number> {
    const now = this.deps.clock.now();
    const stuck = await this.deps.executions.listStuck({
      startedBefore: now - this.deps.policy.stuckAfterMs,
      limit: this.deps.options.batchSize,
    });
    let recovered = 0;

    for (const execution of stuck) {
      if (await this.recover(execution, now)) recovered += 1;
    }

    return recovered;
  }

  /**
   * Recovers one execution; false when a concurrent update won and its state stands, or when the
   * provider could not be rested first and the next run has to try again.
   */
  private async recover(execution: Execution, now: number): Promise<boolean> {
    if (!(await coolInterruptedProvider(this.deps, execution, now))) return false;

    const health = await this.deps.health.get(execution.provider);

    execution.recoverInterrupted(
      now,
      retryScheduleFor(this.deps, {
        attempt: execution.attemptsStarted,
        now,
        businessDate: execution.businessDate,
        providerBlockedUntil: health.blockedUntil,
      }),
    );
    const saved = await this.deps.executions.save(execution);

    if (saved.kind === SAVE_RESULT_KIND.STALE) return false;

    this.deps.metrics.increment(METRIC.DISPATCH_STUCK_RECOVERED, { provider: execution.provider });
    this.deps.logger.warn('stuck attempt recovered', {
      executionId: execution.id,
      provider: execution.provider,
      attempt: execution.attemptsStarted,
      status: saved.execution.status,
    });

    return true;
  }
}
