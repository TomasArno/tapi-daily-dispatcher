/** A call that started while another call to the same provider was still in flight. */
export interface Violation {
  readonly provider: string;
  readonly at: string;
  /** Calls to the same provider already in flight when this one started. */
  readonly concurrentWith: number;
  readonly idempotencyKey: string | null;
}

/** What the API saw of one provider (or of all of them, in the totals). */
export interface ProviderStats {
  calls: number;
  byStatus: Record<string, number>;
  maxInFlight: number;
  violations: number;
}

/** The tracker's state at one moment, as served by `GET /__admin/stats`. */
export interface StatsSnapshot {
  readonly providers: Readonly<Record<string, ProviderStats>>;
  readonly totals: ProviderStats;
  /** The first violations, for diagnosis; `totals.violations` is the real count. */
  readonly violationLog: readonly Violation[];
}
