import type { Clock } from '../../src/shared/kernel/index.js';
import type { TaskFailure, Timer, TimerHandle } from './types/scheduler.types.js';

/**
 * Lets every pending promise continuation run. In-memory adapters only resolve promises, so the
 * whole microtask queue drains before the next macrotask: one setImmediate is enough.
 */
export function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** A promise that never settles: how a crashed process "returns". */
export function hang<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

/**
 * Discrete-event scheduler over virtual time. Cooperative tasks await `sleep`; `runUntil` pops
 * timers in (time, insertion) order, fires every timer due at the same instant, then drains the
 * microtask queue before moving on. Several tasks can therefore be "inside" an API call at
 * overlapping virtual times, and the interleaving is a pure function of the program: no wall clock
 * is ever read.
 */
export class VirtualScheduler implements Clock {
  private current: number;
  private seq = 0;
  private readonly heap: Timer[] = [];
  private readonly failed: TaskFailure[] = [];
  private fired = 0;

  constructor(startMs: number) {
    this.current = startMs;
  }

  /** The current virtual time in epoch milliseconds. */
  now(): number {
    return this.current;
  }

  /** Timers fired so far (cancelled ones excluded). */
  get firedTimers(): number {
    return this.fired;
  }

  /** Tasks that rejected so far, in the order they failed. */
  get failures(): readonly TaskFailure[] {
    return this.failed;
  }

  /** Runs `fire` at virtual `time` (clamped to now: time never goes backwards). */
  at(time: number, fire: () => void): TimerHandle {
    const timer: Timer = {
      time: Math.max(time, this.current),
      seq: this.seq++,
      fire,
      cancelled: false,
    };

    this.push(timer);

    return {
      cancel: () => {
        timer.cancelled = true;
      },
    };
  }

  /** Runs `fire` `ms` of virtual time from now (negative waits count as zero). */
  after(ms: number, fire: () => void): TimerHandle {
    return this.at(this.current + Math.max(0, ms), fire);
  }

  /** Resolves after `ms` of virtual time; how cooperative tasks wait. */
  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.after(ms, resolve);
    });
  }

  /** Starts a cooperative task. A rejection is recorded, never thrown into the event loop. */
  spawn(task: string, body: () => Promise<void>): void {
    body().catch((error: unknown) => {
      this.failed.push({
        task,
        at: this.current,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      });
    });
  }

  /** Advances virtual time to `end`, firing every timer due on the way. */
  async runUntil(end: number): Promise<void> {
    await settle();

    for (;;) {
      const next = this.peek();

      if (next === undefined || next.time > end) break;

      this.current = next.time;
      let firedAny = false;

      while (this.peek()?.time === this.current) {
        const timer = this.pop();

        if (timer === undefined || timer.cancelled) continue;

        this.fired += 1;
        firedAny = true;
        timer.fire();
      }

      if (firedAny) await settle();
    }

    if (end > this.current) this.current = end;
  }

  /** Live timers still queued. */
  pendingTimers(): number {
    return this.heap.filter((timer) => !timer.cancelled).length;
  }

  /** The next live timer without removing it; cancelled ones on top are discarded. */
  private peek(): Timer | undefined {
    for (;;) {
      const top = this.heap[0];

      if (top === undefined || !top.cancelled) return top;

      this.pop();
    }
  }

  /** Inserts a timer, sifting it up so the heap stays ordered by (time, seq). */
  private push(timer: Timer): void {
    const heap = this.heap;

    heap.push(timer);
    let index = heap.length - 1;

    while (index > 0) {
      const parent = (index - 1) >> 1;
      const up = heap[parent];

      if (up === undefined || !before(timer, up)) break;

      heap[index] = up;
      index = parent;
    }

    heap[index] = timer;
  }

  /** Removes and returns the top timer, sifting the last one down from the root. */
  private pop(): Timer | undefined {
    const heap = this.heap;
    const top = heap[0];
    const last = heap.pop();

    if (top === undefined || last === undefined || heap.length === 0) return top;

    let index = 0;

    for (;;) {
      const left = 2 * index + 1;
      const right = left + 1;
      let smallest = last;
      let target = index;
      const l = heap[left];
      const r = heap[right];

      if (l !== undefined && before(l, smallest)) {
        smallest = l;
        target = left;
      }

      if (r !== undefined && before(r, smallest)) {
        smallest = r;
        target = right;
      }

      if (target === index) break;

      heap[index] = smallest;
      index = target;
    }

    heap[index] = last;

    return top;
  }
}

/** Heap order: earlier time first, insertion order among timers due at the same instant. */
function before(a: Timer, b: Timer): boolean {
  return a.time < b.time || (a.time === b.time && a.seq < b.seq);
}

/**
 * Wakes idle workers when the queue may have something for them (enqueue, ack, a hold or a
 * visibility timeout running out) instead of polling: idle virtual time then costs nothing.
 * `wait` still returns after `maxMs` as a safety net, like a long poll.
 */
export class Doorbell {
  private waiters: { resolve: () => void; timer: TimerHandle | null }[] = [];
  private rings = 0;

  constructor(private readonly scheduler: VirtualScheduler) {}

  /** Read before looking at the queue; pass to `wait` so a ring in between is not lost. */
  get generation(): number {
    return this.rings;
  }

  /**
   * Waits for the next ring, or `maxMs`, whichever comes first.
   *
   * @param maxMs - Longest wait, a safety net like a long poll.
   * @param since - The `generation` read before looking at the queue; resolves at once when a
   * ring happened since.
   */
  wait(maxMs: number, since: number): Promise<void> {
    if (since !== this.rings) return Promise.resolve();

    return new Promise((resolve) => {
      const waiter: { resolve: () => void; timer: TimerHandle | null } = { resolve, timer: null };

      waiter.timer = this.scheduler.after(maxMs, () => {
        this.waiters = this.waiters.filter((other) => other !== waiter);
        resolve();
      });
      this.waiters.push(waiter);
    });
  }

  /** Wakes every waiter now. */
  ring(): void {
    this.rings += 1;
    const waiting = this.waiters;

    this.waiters = [];

    for (const waiter of waiting) {
      waiter.timer?.cancel();
      waiter.resolve();
    }
  }

  /** Schedules a ring at virtual `time`. */
  ringAt(time: number): void {
    this.scheduler.at(time, () => this.ring());
  }
}
