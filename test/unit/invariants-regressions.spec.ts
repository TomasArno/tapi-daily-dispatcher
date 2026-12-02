import { describe, expect, it } from 'vitest';
import type {
  ApiCallRequest,
  CallOutcome,
  Execution,
  ExecutionStore,
  InternalApiClient,
  SaveExecutionResult,
} from '../../src/dispatch/index.js';
import { ProcessExecution, PumpDueRetries, queuedMessageOf } from '../../src/dispatch/index.js';
import type { Clock } from '../../src/shared/kernel/index.js';
import { executionIdOf } from '../../src/shared/kernel/index.js';
import { DelegatingExecutionStore } from '../../tools/simulator/sabotage.js';
import { GLOBEX, TODAY, dispatchWorld, message, record, rid } from '../support/dispatch-world.js';

/**
 * Core bugs found by the simulator (tools/simulator), reduced to the smallest reproduction and
 * kept as regression tests after the fix. The simulator replay is in the comment above each test.
 */

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** An API whose calls stay in flight until the test releases them. */
class GatedApi implements InternalApiClient {
  readonly calls: { request: ApiCallRequest; startedAt: number; endedAt: number | null }[] = [];
  private readonly gates: (() => void)[] = [];

  constructor(private readonly clock: Clock) {}

  async call(request: ApiCallRequest): Promise<CallOutcome> {
    const entry = { request, startedAt: this.clock.now(), endedAt: null as number | null };

    this.calls.push(entry);
    await new Promise<void>((resolve) => this.gates.push(resolve));
    entry.endedAt = this.clock.now();

    return { kind: 'http', status: 200, body: '{}', durationMs: 1 };
  }

  inFlight(): number {
    return this.calls.filter((call) => call.endedAt === null).length;
  }

  releaseAll(): void {
    for (const release of this.gates.splice(0)) release();
  }
}

/** A database whose writes take `ms` of (virtual) time. */
class SlowSaveStore extends DelegatingExecutionStore {
  constructor(
    inner: ExecutionStore,
    private readonly advance: () => void,
  ) {
    super(inner);
  }

  override save(execution: Execution): Promise<SaveExecutionResult> {
    this.advance();

    return this.inner.save(execution);
  }
}

describe('regressions found by the simulator', () => {
  /**
   * I3: "attempt N only starts if 1..N−1 finished".
   * Scenario: the record moves to another provider while attempt 1 is in flight, and the
   * message's visibility expires mid-call (R14 says the lease covers that case). The redelivered
   * message is re-routed to the new provider; ProcessExecution.redelivered() then checks the
   * lease of the NEW provider (`leases.current(ctx.message.provider)`, process-execution.ts),
   * finds none, and recovers attempt 1 as `interrupted` while its call is still running on the
   * old provider. The pump then starts attempt 2 in parallel, and attempt 1's real answer is
   * dropped as "attempt result lost to a concurrent update".
   * Suspected fix: check the lease of `execution.provider` (the provider the open attempt calls).
   * Simulator: pnpm simulate -- --preset steady --seed 1 --scenario-file <file with
   *   {"records":300,"providers":3,"latencySpread":1,
   *    "profile":{"stage1":{"kind":"uniform","minMs":8000,"maxMs":12000},
   *               "stage2":{"kind":"uniform","minMs":6000,"maxMs":12000}},
   *    "faults":{"visibilityExpiry":0.5,"moveRecords":[{"day":0,"minute":5,"count":30}, … every 2 min]}}>
   *   → I3 violation on rec-000151:2026-01-05.
   */
  it('I3: a provider move plus redelivery does not start attempt 2 during attempt 1', async () => {
    const world = dispatchWorld();
    const api = new GatedApi(world.clock);
    const deps = { ...world, api };
    const processor = new ProcessExecution(deps);

    world.catalog.upsert(record('r1'));
    await world.queue.enqueue([queuedMessageOf(message('r1'))]);

    const [first] = await world.queue.receive(1);

    if (first === undefined) throw new Error('no delivery');

    void processor.execute(first); // worker A: attempt 1 is now in flight to acme
    await settle();
    expect(api.inFlight()).toBe(1);

    world.catalog.upsert(record('r1', GLOBEX)); // the record moves to globex mid-call
    world.clock.advance(1_000);
    await world.queue.hold(first, 0); // the message's visibility expires mid-call
    const [again] = await world.queue.receive(1);

    if (again === undefined) throw new Error('no redelivery');

    expect(await processor.execute(again)).toEqual({ kind: 'ack' }); // re-routed to globex
    await world.queue.ack(again);
    const [rerouted] = await world.queue.receive(1);

    if (rerouted === undefined) throw new Error('no re-routed message');

    await processor.execute(rerouted);
    await world.queue.ack(rerouted);

    // Attempt 1 is still running: nothing may declare it interrupted yet…
    const execution = await world.executions.find(executionIdOf(rid('r1'), TODAY));

    expect(execution?.status).toBe('in_progress');

    // …and no second attempt may start while it runs.
    world.clock.advance(world.policy.retryMaxDelayMs);
    await new PumpDueRetries({ ...world, options: { batchSize: 10 } }).execute();

    for (let round = 0; round < 3; round++) {
      const [next] = await world.queue.receive(1);

      if (next === undefined) break;

      void processor
        .execute(next)
        .then((d) => (d.kind === 'ack' ? world.queue.ack(next) : undefined));
      await settle();
    }

    expect(api.inFlight()).toBeLessThanOrEqual(1);
    api.releaseAll();
  });

  /**
   * I4: "no call starts after the deadline of its business date".
   * Scenario: an attempt passes the deadline re-check in ProcessExecution.attempt()
   * (`startedAt >= deadlineOf(...)`, process-execution.ts) a moment before the deadline, then
   * `executions.save(starting)` takes longer than that moment and the call is sent after the
   * deadline. No re-check happens between the save and `api.call`.
   * Suspected fix: re-read the clock after the save and expire instead of calling, or keep a
   * margin (deadline − save latency budget) in the check.
   * Simulator: pnpm simulate -- --preset steady --seed 5 --scenario
   *   '{"records":6000,"providers":1,"latencySpread":1,
   *     "profile":{"stage1":{"kind":"fixed","ms":5000},"stage2":{"kind":"uniform","minMs":8000,"maxMs":12000}},
   *     "faults":{"storeLatency":{"minMs":200,"maxMs":3000}}}'
   *   → I4: rec-003952:2026-01-05#1 started 159 ms after the deadline.
   */
  it('I4: a slow save before the deadline does not let the call start after it', async () => {
    const world = dispatchWorld();
    const deadline = world.calendar.deadlineOf(TODAY);

    world.clock.set(deadline - 500);
    const executions = new SlowSaveStore(world.executions, () => world.clock.advance(2_000));
    const processor = new ProcessExecution({ ...world, executions });

    world.catalog.upsert(record('r1'));

    await processor.execute({ message: message('r1'), deliveryCount: 1, receipt: 'r-1' });

    for (const call of world.api.calls) expect(call.startedAt).toBeLessThan(deadline);
  });
});
