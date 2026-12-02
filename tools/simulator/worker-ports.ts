import type {
  ApiCallRequest,
  CallOutcome,
  Delivery,
  ExecutionInbox,
  ExecutionMessage,
  ExecutionQueue,
  InternalApiClient,
  QueuedMessage,
} from '../../src/dispatch/index.js';
import { executionIdOf } from '../../src/shared/kernel/index.js';
import type { SimulatedApi } from './api.js';
import { bump, sortedRecord } from './utils/collections.utils.js';
import { hash01 } from './rng.js';
import type { SimQueue } from './types/sabotage.types.js';
import type { Doorbell, VirtualScheduler } from './scheduler.js';
import { hang } from './scheduler.js';
import { CRASH_POINT } from './constants/worker-ports.constants.js';
import type { CrashPoint, InjectionContext, Wrap } from './types/worker-ports.types.js';

/** Counts of every fault actually injected, by name. */
export class FaultCounters {
  private readonly counts = new Map<string, number>();

  /** Records `by` more injections of the fault called `name`. */
  add(name: string, by = 1): void {
    bump(this.counts, name, by);
  }

  /** The counts as a record ordered by fault name. */
  toJSON(): Record<string, number> {
    return sortedRecord(this.counts.entries());
  }
}

/**
 * One worker process. When it crashes every port call it makes from then on never returns, so
 * nothing it had in hand (lease, message, half-saved attempt) is released, which is exactly what a killed
 * process leaves behind.
 */
export class WorkerContext {
  private crashed = false;

  constructor(
    readonly id: string,
    private readonly onCrash: (worker: WorkerContext, point: CrashPoint) => void,
  ) {}

  /**
   * Whether this worker has crashed. It is a method because a crash can happen during any
   * `await`, and TypeScript would keep a getter's value narrowed across it.
   */
  hasCrashed(): boolean {
    return this.crashed;
  }

  /** Kills the worker at `point` and tells the simulation to schedule its replacement. */
  crash(point: CrashPoint): void {
    if (this.crashed) return;

    this.crashed = true;
    this.onCrash(this, point);
  }

  /**
   * Runs a port call for a worker that is alive. A dead worker never gets an answer, and one that
   * dies while the call is in flight never sees its result.
   */
  async live<T>(op: () => Promise<T>): Promise<T> {
    if (this.hasCrashed()) return hang<T>();

    const value = await op();

    if (this.hasCrashed()) return hang<T>();

    return value;
  }
}

/** Routes every method call of a port (all async) through `wrap`. */
export function guarded<T extends object>(target: T, wrap: Wrap): T {
  return new Proxy(target, {
    get(object, property) {
      const value: unknown = Reflect.get(object, property);

      if (typeof value !== 'function') return value;

      return (...args: unknown[]) =>
        wrap(() => Promise.resolve(Reflect.apply(value, object, args) as unknown));
    },
  });
}

/**
 * The shared queue, ringing the workers' doorbell whenever a message may have become
 * deliverable: on enqueue, on ack (the group unblocks), when a hold or a visibility timeout runs
 * out.
 */
export class RingingQueue implements ExecutionQueue, ExecutionInbox {
  private readonly acked = new Set<string>();

  constructor(
    private readonly inner: SimQueue,
    private readonly bell: Doorbell,
    private readonly scheduler: VirtualScheduler,
    private readonly visibilityTimeoutMs: number,
  ) {}

  /** Enqueues, then wakes idle workers. */
  async enqueue(messages: readonly QueuedMessage[]): Promise<void> {
    await this.inner.enqueue(messages);
    if (messages.length > 0) this.bell.ring();
  }

  /** Receives, and schedules a wake-up for when the received messages become visible again. */
  async receive(maxMessages: number, waitMs: number): Promise<readonly Delivery[]> {
    const deliveries = await this.inner.receive(maxMessages, waitMs);

    if (deliveries.length > 0) this.bell.ringAt(this.scheduler.now() + this.visibilityTimeoutMs);

    return deliveries;
  }

  /** Acks, remembering the receipt, then wakes workers: the group may be unblocked. */
  async ack(delivery: Delivery): Promise<void> {
    this.acked.add(delivery.receipt);
    await this.inner.ack(delivery);
    this.bell.ring();
  }

  /** Holds the message and schedules a wake-up for when the hold ends. */
  async hold(delivery: Delivery, forMs: number): Promise<void> {
    await this.inner.hold(delivery, forMs);
    this.bell.ringAt(this.scheduler.now() + Math.max(0, forMs));
  }

  /** Whether the delivery was acked, so a late visibility expiry can skip it. */
  wasAcked(delivery: Delivery): boolean {
    return this.acked.has(delivery.receipt);
  }
}

/** A worker's view of the queue, with the delivery-level faults. */
export class WorkerInbox implements ExecutionInbox, ExecutionQueue {
  /** Messages that are themselves injected copies: never duplicated again. */
  private static readonly copies = new WeakSet<ExecutionMessage>();
  private duplicates = 0;

  constructor(
    private readonly worker: WorkerContext,
    private readonly queue: RingingQueue,
    private readonly injection: InjectionContext,
  ) {}

  /** Receives through the shared queue, then injects delivery-level faults into each message. */
  receive(maxMessages: number, waitMs: number): Promise<readonly Delivery[]> {
    return this.worker.live(async () => {
      const deliveries = await this.queue.receive(maxMessages, waitMs);

      for (const delivery of deliveries) this.inject(delivery);

      return deliveries;
    });
  }

  /** Acks as this worker; never returns once the worker is dead. */
  ack(delivery: Delivery): Promise<void> {
    return this.worker.live(() => this.queue.ack(delivery));
  }

  /** Holds as this worker; never returns once the worker is dead. */
  hold(delivery: Delivery, forMs: number): Promise<void> {
    return this.worker.live(() => this.queue.hold(delivery, forMs));
  }

  /** Enqueues as this worker; never returns once the worker is dead. */
  enqueue(messages: readonly QueuedMessage[]): Promise<void> {
    return this.worker.live(() => this.queue.enqueue(messages));
  }

  /** Draws this delivery's faults: a visibility expiry mid-processing and a delayed duplicate. */
  private inject(delivery: Delivery): void {
    const { seed, scheduler, faults, counters } = this.injection;
    const { message } = delivery;
    const id = executionIdOf(message.recordId, message.businessDate);
    /** Keyed draw for this delivery of this message. */
    const draw = (purpose: string): number =>
      hash01(seed, purpose, id, message.attempt, delivery.deliveryCount);

    if (draw('visibility') < faults.visibilityExpiry) {
      // Visibility runs out while this worker is still on it. The group unblocks and the
      // message is delivered again, possibly while the call is in flight.
      scheduler.after(1_000 + Math.floor(draw('visibility_at') * 24_000), () => {
        if (this.queue.wasAcked(delivery)) return;

        counters.add('visibility_expired_mid_processing');
        void this.queue.hold(delivery, 0);
      });
    }

    if (!WorkerInbox.copies.has(message) && draw('duplicate') < faults.duplicateDelivery) {
      const duplicate: ExecutionMessage = { ...message };

      WorkerInbox.copies.add(duplicate);
      const copy: QueuedMessage = {
        message: duplicate,
        groupKey: message.provider,
        dedupKey: `dup:${this.worker.id}:${++this.duplicates}`,
      };

      scheduler.after(10_000 + Math.floor(draw('duplicate_at') * 600_000), () => {
        counters.add('duplicate_delivery');
        void this.queue.enqueue([copy]);
      });
    }
  }
}

/** A worker's API client: the call-level faults (freeze, the three crash points). */
export class WorkerApiClient implements InternalApiClient {
  constructor(
    private readonly worker: WorkerContext,
    private readonly api: SimulatedApi,
    private readonly injection: InjectionContext,
  ) {}

  /**
   * Calls the simulated API, injecting the call-level faults. A crash or a dead worker makes the
   * call never return, like a killed process.
   */
  async call(request: ApiCallRequest): Promise<CallOutcome> {
    const { seed, scheduler, faults, counters, providerIndex } = this.injection;

    if (this.worker.hasCrashed()) return hang();

    /** Keyed draw for this (execution, attempt). */
    const draw = (purpose: string): number =>
      hash01(seed, purpose, request.idempotencyKey, request.attempt);

    const freeze = faults.freeze;

    if (
      freeze !== null &&
      (freeze.provider === null || providerIndex.get(request.provider) === freeze.provider) &&
      draw('freeze') < freeze.probability
    ) {
      // The lease is held and the attempt saved, but the request is not sent yet. This is the known limit of I1.
      counters.add('worker_freeze');
      await scheduler.sleep(freeze.durationMs);
      if (this.worker.hasCrashed()) return hang();
    }

    if (draw('crash_before') < faults.crashBeforeCall) {
      this.worker.crash(CRASH_POINT.BEFORE_CALL);

      return hang();
    }

    const plan = this.api.begin(request, this.worker.id);

    if (draw('crash_during') < faults.crashDuringCall) {
      await scheduler.sleep(Math.floor(draw('crash_during_at') * plan.clientDelayMs));
      plan.call.clientEnd = scheduler.now();
      this.worker.crash(CRASH_POINT.DURING_CALL);

      return hang();
    }

    await scheduler.sleep(plan.clientDelayMs);
    plan.call.clientEnd = scheduler.now();
    if (this.worker.hasCrashed()) return hang();

    if (draw('crash_after') < faults.crashAfterAnswer) {
      this.worker.crash(CRASH_POINT.AFTER_ANSWER);

      return hang();
    }

    return plan.outcome;
  }
}
