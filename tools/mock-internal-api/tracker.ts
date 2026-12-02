import { MAX_LOGGED_VIOLATIONS } from './constants/tracker.constants.js';
import type { ProviderStats, StatsSnapshot, Violation } from './types/tracker.types.js';

/** Stats of a provider that has not been called yet. */
const emptyStats = (): ProviderStats => ({
  calls: 0,
  byStatus: {},
  maxInFlight: 0,
  violations: 0,
});

/** Adds two status-to-count tables, keeping the keys of `base` first. */
const mergeCounts = (
  base: Readonly<Record<string, number>>,
  extra: Readonly<Record<string, number>>,
): Record<string, number> =>
  Object.entries(extra).reduce(
    (merged, [status, count]) => ({ ...merged, [status]: (merged[status] ?? 0) + count }),
    { ...base },
  );

/**
 * Invariant I1 as seen from the API side. It counts the calls in flight per provider. A call that
 * starts while another one of the same provider is still running is a violation, whoever's fault.
 */
export class InFlightTracker {
  private readonly stats = new Map<string, ProviderStats>();
  private readonly inFlight = new Map<string, number>();
  private readonly log: Violation[] = [];

  /** Registers the start of a call and records a violation if the provider already had one. */
  begin(provider: string, idempotencyKey: string | null): void {
    const current = this.inFlight.get(provider) ?? 0;
    const stats = this.statsOf(provider);

    stats.calls += 1;

    if (current > 0) {
      stats.violations += 1;

      if (this.log.length < MAX_LOGGED_VIOLATIONS) {
        this.log.push({
          provider,
          at: new Date().toISOString(),
          concurrentWith: current,
          idempotencyKey,
        });
      }
    }

    this.inFlight.set(provider, current + 1);
    stats.maxInFlight = Math.max(stats.maxInFlight, current + 1);
  }

  /**
   * Registers the end of a call and counts it under its status.
   *
   * @param provider - the provider the call went to.
   * @param status - an HTTP status as text, or a label such as "hang".
   */
  end(provider: string, status: string): void {
    const stats = this.statsOf(provider);

    stats.byStatus[status] = (stats.byStatus[status] ?? 0) + 1;
    this.inFlight.set(provider, Math.max(0, (this.inFlight.get(provider) ?? 1) - 1));
  }

  /** A copy of the stats per provider (sorted by name), their totals and the violation log. */
  snapshot(): StatsSnapshot {
    const entries = [...this.stats.entries()].sort(([a], [b]) => a.localeCompare(b));
    const totals = entries.reduce<ProviderStats>(
      (sum, [, stats]) => ({
        calls: sum.calls + stats.calls,
        byStatus: mergeCounts(sum.byStatus, stats.byStatus),
        maxInFlight: Math.max(sum.maxInFlight, stats.maxInFlight),
        violations: sum.violations + stats.violations,
      }),
      emptyStats(),
    );

    return {
      providers: Object.fromEntries(
        entries.map(([name, stats]) => [name, { ...stats, byStatus: { ...stats.byStatus } }]),
      ),
      totals,
      violationLog: [...this.log],
    };
  }

  /** Forgets every count, call in flight and logged violation. */
  reset(): void {
    this.stats.clear();
    this.inFlight.clear();
    this.log.length = 0;
  }

  /** The stats of a provider, created on its first call. */
  private statsOf(provider: string): ProviderStats {
    const existing = this.stats.get(provider);

    if (existing !== undefined) return existing;

    const created = emptyStats();

    this.stats.set(provider, created);

    return created;
  }
}
