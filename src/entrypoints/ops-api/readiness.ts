import type { Clock, DependencyCheck, Logger } from '../../shared/kernel/index.js';
import { checkAll } from '../shared/dependencies.js';
import { describeDown, isUp } from '../shared/utils/dependencies.utils.js';
import { READINESS_STATUS } from './constants/app.constants.js';
import type { ReadinessReport } from './types/app.types.js';

/**
 * Probes every dependency in parallel and turns the result into the readiness answer. A down
 * dependency is logged with its reason, which the answer itself leaves out.
 */
export async function probeReadiness(
  dependencies: readonly DependencyCheck[],
  timeoutMs: number,
  runtime: { readonly clock: Clock; readonly logger: Logger },
): Promise<ReadinessReport> {
  const checked = await checkAll(dependencies, timeoutMs, runtime.clock);
  const ready = checked.every(isUp);

  if (!ready) runtime.logger.warn('not ready', { down: describeDown(checked) });

  return {
    status: ready ? READINESS_STATUS.READY : READINESS_STATUS.NOT_READY,
    checks: Object.fromEntries(
      checked.map(({ name, result, latencyMs }) => [name, { status: result.status, latencyMs }]),
    ),
  };
}

/**
 * Readiness shared by every caller for a short window, and single-flight: while one round of
 * probes runs, other callers wait for it instead of starting their own. Without this, N probing
 * clients mean N database queries per interval, and more of them exactly when the database slows.
 */
export class CachedReadiness {
  private inFlight: Promise<ReadinessReport> | undefined;
  private last: { readonly at: number; readonly report: ReadinessReport } | undefined;

  constructor(
    private readonly probe: () => Promise<ReadinessReport>,
    private readonly clock: Clock,
    private readonly ttlMs: number,
  ) {}

  /** The cached answer while fresh; otherwise the round in flight, or a new one. */
  current(): Promise<ReadinessReport> {
    if (this.last !== undefined && this.clock.now() - this.last.at < this.ttlMs) {
      return Promise.resolve(this.last.report);
    }

    this.inFlight ??= this.probe()
      .then((report) => {
        this.last = { at: this.clock.now(), report };

        return report;
      })
      .finally(() => {
        this.inFlight = undefined;
      });

    return this.inFlight;
  }
}
