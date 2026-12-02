/** The part of `process` the fatal-error hook needs, so tests can drive it without crashing. */
export interface FatalErrorTarget {
  /** Subscribes to a process event. */
  on(event: string, listener: (error: unknown) => void): unknown;
  /** Ends the process with a code. */
  exit(code: number): void;
}
