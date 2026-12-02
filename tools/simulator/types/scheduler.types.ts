/** A pending timer. `cancelled` timers stay in the heap and are skipped when popped. */
export interface Timer {
  readonly time: number;
  readonly seq: number;
  /** What the timer does when its time comes. */
  readonly fire: () => void;
  cancelled: boolean;
}

/** What `VirtualScheduler.at` returns so a pending timer can be dropped. */
export interface TimerHandle {
  /** Stops the timer from firing; a no-op once it has fired. */
  cancel(): void;
}

/** A cooperative task that rejected: recorded instead of thrown into the event loop. */
export interface TaskFailure {
  readonly task: string;
  readonly at: number;
  readonly error: string;
}
