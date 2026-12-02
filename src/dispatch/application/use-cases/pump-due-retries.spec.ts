import { describe, expect, it } from 'vitest';
import type { DispatchWorld } from '../../../../test/support/dispatch-world.js';
import { ACME, TODAY, dispatchWorld, message } from '../../../../test/support/dispatch-world.js';
import { InMemoryExecutionStore } from '../../../infrastructure/in-memory/index.js';
import { executionIdOf, toRecordId } from '../../../shared/kernel/index.js';
import { Execution } from '../../domain/execution.js';
import type { ExecutionStore, SaveExecutionResult } from '../ports/execution-store.js';
import { PumpDueRetries } from './pump-due-retries.js';

async function scheduled(store: ExecutionStore, id: string, nextAttemptAt: number) {
  const execution = Execution.startFirstAttempt({
    recordId: toRecordId(id),
    businessDate: TODAY,
    provider: ACME,
    now: 0,
    maxAttempts: 5,
  });

  execution.completeAttempt(
    {
      attempt: 1,
      finishedAt: 1,
      outcome: 'timeout',
      verdict: 'retryable',
      httpStatus: null,
      durationMs: 1,
      result: null,
    },
    { maxAttempts: 5, deadline: Number.MAX_SAFE_INTEGER, nextAttemptAt },
  );
  await store.save(execution);
}

class ObservedExecutionStore extends InMemoryExecutionStore {
  onSave: () => void = () => undefined;

  override save(execution: Execution): Promise<SaveExecutionResult> {
    this.onSave();

    return super.save(execution);
  }
}

const pump = (world: DispatchWorld) => new PumpDueRetries({ ...world, options: { batchSize: 2 } });
const received = async (world: DispatchWorld) =>
  (await world.queue.receive(10)).map((d) => d.message);

describe('PumpDueRetries', () => {
  it('enqueues the next attempt of every due retry and marks it enqueued', async () => {
    const world = dispatchWorld();
    const now = world.clock.now();

    await scheduled(world.executions, 'due', now - 1);

    expect(await pump(world).execute()).toBe(1);

    expect(await received(world)).toEqual([message('due', { attempt: 2 })]);
    const execution = await world.executions.find(executionIdOf(toRecordId('due'), TODAY));

    expect(execution?.retryEnqueuedAt).toBe(now);
  });

  it('ignores retries that are not due yet', async () => {
    const world = dispatchWorld();

    await scheduled(world.executions, 'later', world.clock.now() + 1);
    expect(await pump(world).execute()).toBe(0);
  });

  it('does not re-enqueue within requeueGraceMs, but does after it', async () => {
    const world = dispatchWorld({ policy: { requeueGraceMs: 60_000 } });

    await scheduled(world.executions, 'due', world.clock.now());
    await pump(world).execute();
    world.clock.advance(59_999);
    expect(await pump(world).execute()).toBe(0);
    world.clock.advance(1);
    expect(await pump(world).execute()).toBe(1);
  });

  it('pages through more due retries than one batch', async () => {
    const world = dispatchWorld();

    for (const id of ['a', 'b', 'c', 'd', 'e'])
      await scheduled(world.executions, id, world.clock.now());
    expect(await pump(world).execute()).toBe(5);
  });

  it('enqueues before marking, so a lost mark can only duplicate, never lose', async () => {
    const world = dispatchWorld();
    const executions = new ObservedExecutionStore();

    await scheduled(executions, 'due', world.clock.now());
    const saves: string[] = [];

    executions.onSave = () => saves.push(`save after ${world.queue.pendingCount()} queued`);
    await new PumpDueRetries({ ...world, executions, options: { batchSize: 10 } }).execute();
    expect(saves).toEqual(['save after 1 queued']);
  });
});
