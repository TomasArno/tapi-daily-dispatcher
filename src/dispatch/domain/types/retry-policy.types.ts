/** The backoff knobs, in milliseconds. */
export interface RetryPolicyConfig {
  readonly retryBaseDelayMs: number;
  readonly retryMinDelayMs: number;
  readonly retryMaxDelayMs: number;
}

/** What the next-retry computation needs to know about the attempt that just ended. */
export interface RetryTiming {
  /** The attempt that just finished. */
  readonly attempt: number;
  readonly now: number;
  /** When the provider's pause or breaker ends, if it is blocked; the retry never starts earlier. */
  readonly providerBlockedUntil: number | null;
}
