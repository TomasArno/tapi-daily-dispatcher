import { beforeEach, describe, expect, it } from 'vitest';
import type { DispatchWorld } from '../../../../test/support/dispatch-world.js';
import {
  ACME,
  GLOBEX,
  TODAY,
  dispatchWorld,
  message,
  record,
  throttleProvider,
} from '../../../../test/support/dispatch-world.js';
import { InMemoryExecutionStore } from '../../../infrastructure/in-memory/index.js';
import { executionIdOf, toRecordId } from '../../../shared/kernel/index.js';
import { Execution } from '../../domain/execution.js';
import type { Delivery } from '../ports/execution-inbox.js';
import type { SaveExecutionResult } from '../ports/execution-store.js';
import { ProcessExecution } from './process-execution.js';

const delivery = (overrides: Partial<Delivery['message']> = {}, deliveryCount = 1): Delivery => ({
  message: message('rec-1', overrides),
  deliveryCount,
  receipt: 'r-1',
});
const ID = executionIdOf(toRecordId('rec-1'), TODAY);
const ACK = { kind: 'ack' };

/** Lets a test inject a concurrent writer right before the use case saves. */
class RacingExecutionStore extends InMemoryExecutionStore {
  beforeNextSave: (() => Promise<void>) | null = null;

  override async save(execution: Execution): Promise<SaveExecutionResult> {
    const interfere = this.beforeNextSave;

    this.beforeNextSave = null;
    if (interfere) await interfere();

    return super.save(execution);
  }
}

function useCase(world: DispatchWorld, executions = world.executions): ProcessExecution {
  return new ProcessExecution({ ...world, executions });
}

async function seedExecution(world: DispatchWorld, build: () => Execution): Promise<void> {
  const saved = await world.executions.save(build());

  expect(saved.kind).toBe('saved');
}

function retryScheduledAfterAttempt1(world: DispatchWorld, nextAttemptAt: number): Execution {
  const execution = Execution.startFirstAttempt({
    recordId: toRecordId('rec-1'),
    businessDate: TODAY,
    provider: ACME,
    now: world.clock.now() - 60_000,
    maxAttempts: world.policy.maxAttempts,
  });

  execution.completeAttempt(
    {
      attempt: 1,
      finishedAt: world.clock.now() - 59_000,
      outcome: 'http',
      verdict: 'retryable',
      httpStatus: 500,
      durationMs: 1_000,
      result: null,
    },
    { maxAttempts: world.policy.maxAttempts, deadline: Number.MAX_SAFE_INTEGER, nextAttemptAt },
  );

  return execution;
}

function inProgressSince(world: DispatchWorld, startedAt: number): Execution {
  return Execution.startFirstAttempt({
    recordId: toRecordId('rec-1'),
    businessDate: TODAY,
    provider: ACME,
    now: startedAt,
    maxAttempts: world.policy.maxAttempts,
  });
}

describe('ProcessExecution', () => {
  let world: DispatchWorld;

  beforeEach(() => {
    world = dispatchWorld();
    world.catalog.upsert(record('rec-1'));
  });

  describe('happy path', () => {
    it('calls the API once with the execution id as idempotency key and records success', async () => {
      world.api.scriptForExecution(ID, {
        outcome: { kind: 'http', status: 200, body: '{"answer":1}', durationMs: 120 },
        latencyMs: 120,
      });

      const disposition = await useCase(world).execute(delivery());

      expect(disposition).toEqual(ACK);
      expect(world.api.calls.map((c) => c.request)).toEqual([
        {
          endpoint: '/v1/query/rec-1',
          body: '{"secret":"s3"}',
          idempotencyKey: ID,
          provider: ACME,
          attempt: 1,
          timeoutMs: world.policy.requestTimeoutMs,
        },
      ]);
      const saved = await world.executions.find(ID);

      expect(saved?.toSnapshot()).toMatchObject({
        status: 'succeeded',
        attemptsStarted: 1,
        result: { httpStatus: 200, body: { kind: 'inline', text: '{"answer":1}' } },
      });
      expect(await world.leases.current(ACME)).toBeNull();
    });

    it('logs executionId, provider and attempt but never the record body or the response', async () => {
      world.api.scriptForExecution(ID, {
        outcome: { kind: 'http', status: 200, body: 'RESPONSE-PII', durationMs: 5 },
      });

      await useCase(world).execute(delivery());

      const completed = world.logger.find('attempt completed');

      expect(completed?.fields).toMatchObject({ executionId: ID, provider: 'acme', attempt: 1 });
      const everything = JSON.stringify(world.logger.entries);

      expect(everything).not.toContain('s3');
      expect(everything).not.toContain('RESPONSE-PII');
    });

    it('marks a non-retryable answer as failed', async () => {
      world.api.scriptForExecution(ID, {
        outcome: { kind: 'http', status: 404, body: 'nope', durationMs: 5 },
      });
      await useCase(world).execute(delivery());
      expect((await world.executions.find(ID))?.status).toBe('failed');
    });

    it('schedules a retry after a retryable answer and counts the failure on the provider', async () => {
      world.api.scriptForExecution(ID, {
        outcome: { kind: 'http', status: 500, body: '', durationMs: 5 },
      });
      await useCase(world).execute(delivery());
      const execution = await world.executions.find(ID);

      expect(execution?.status).toBe('retry_scheduled');
      expect(execution?.nextAttemptAt).toBeGreaterThanOrEqual(
        world.clock.now() + world.policy.retryMinDelayMs,
      );
      expect((await world.health.get(ACME)).consecutiveFailures).toBe(1);
    });

    it('pauses the provider on 429 and never schedules the retry before the pause ends', async () => {
      world.api.scriptForExecution(ID, {
        outcome: { kind: 'http', status: 429, body: '', durationMs: 5, retryAfterMs: 3_600_000 },
      });
      await useCase(world).execute(delivery());
      const health = await world.health.get(ACME);

      expect(health.blockReason).toBe('throttled');
      expect((await world.executions.find(ID))?.nextAttemptAt).toBeGreaterThanOrEqual(
        health.blockedUntil ?? Infinity,
      );
    });

    it('exhausts the execution when the last allowed attempt fails', async () => {
      world = dispatchWorld({ policy: { maxAttempts: 1 } });
      world.catalog.upsert(record('rec-1'));
      world.api.scriptForExecution(ID, { outcome: { kind: 'timeout', durationMs: 30_000 } });
      await useCase(world).execute(delivery());
      expect((await world.executions.find(ID))?.status).toBe('exhausted');
    });

    it('starts the next attempt of a retry_scheduled execution', async () => {
      await seedExecution(world, () => retryScheduledAfterAttempt1(world, world.clock.now()));
      await useCase(world).execute(delivery({ attempt: 2 }));
      expect((await world.executions.find(ID))?.toSnapshot()).toMatchObject({
        status: 'succeeded',
        attemptsStarted: 2,
      });
    });
  });

  describe('step 1: duplicates', () => {
    it('acks a message whose execution is already terminal without calling', async () => {
      await useCase(world).execute(delivery());
      const disposition = await useCase(world).execute(delivery());

      expect(disposition).toEqual(ACK);
      expect(world.api.calls).toHaveLength(1);
      expect(world.metrics.count('dispatch.message', { outcome: 'duplicate' })).toBe(1);
    });
  });

  describe('step 2: deadline (I4)', () => {
    it('expires an open execution once the business day is over and does not call', async () => {
      await seedExecution(world, () => retryScheduledAfterAttempt1(world, world.clock.now()));
      world.clock.set(world.calendar.deadlineOf(TODAY));
      const disposition = await useCase(world).execute(delivery({ attempt: 2 }));

      expect(disposition).toEqual(ACK);
      expect((await world.executions.find(ID))?.status).toBe('expired');
      expect(world.api.calls).toHaveLength(0);
    });

    it('expires a first attempt that arrives after the deadline', async () => {
      world.clock.set(world.calendar.deadlineOf(TODAY) + 1);
      expect(await useCase(world).execute(delivery())).toEqual(ACK);
      expect(world.api.calls).toHaveLength(0);
      expect(world.metrics.count('dispatch.message', { outcome: 'expired' })).toBe(1);
      expect((await world.executions.find(ID))?.toSnapshot()).toMatchObject({
        status: 'expired',
        attemptsStarted: 0,
        attempts: [],
      });
    });

    it('creates nothing after the deadline for a never-started record that was deleted', async () => {
      world.catalog.remove(toRecordId('rec-1'));
      world.clock.set(world.calendar.deadlineOf(TODAY) + 1);
      expect(await useCase(world).execute(delivery())).toEqual(ACK);
      expect(await world.executions.find(ID)).toBeNull();
    });

    it('creates no execution for a stale message after the deadline', async () => {
      world.clock.set(world.calendar.deadlineOf(TODAY) + 1);
      expect(await useCase(world).execute(delivery({ attempt: 2 }))).toEqual(ACK);
      expect(await world.executions.find(ID)).toBeNull();
    });

    it('expires under the record’s current provider when it moved', async () => {
      world.catalog.upsert(record('rec-1', GLOBEX));
      world.clock.set(world.calendar.deadlineOf(TODAY) + 1);
      expect(await useCase(world).execute(delivery())).toEqual(ACK);
      expect((await world.executions.find(ID))?.toSnapshot()).toMatchObject({
        status: 'expired',
        provider: 'globex',
      });
      expect(await world.queue.receive(10)).toHaveLength(0);
    });
  });

  describe('step 3: record lookup', () => {
    it('cancels the execution when the record no longer exists', async () => {
      await seedExecution(world, () => retryScheduledAfterAttempt1(world, world.clock.now()));
      world.catalog.remove(toRecordId('rec-1'));
      expect(await useCase(world).execute(delivery({ attempt: 2 }))).toEqual(ACK);
      expect((await world.executions.find(ID))?.status).toBe('cancelled');
      expect(world.api.calls).toHaveLength(0);
    });

    it('acks without calling when a never-started record was deleted', async () => {
      world.catalog.remove(toRecordId('rec-1'));
      expect(await useCase(world).execute(delivery())).toEqual(ACK);
      expect(await world.executions.find(ID)).toBeNull();
      expect(world.api.calls).toHaveLength(0);
    });

    it('re-routes the message to the record’s current provider and acks', async () => {
      world.catalog.upsert(record('rec-1', GLOBEX));
      expect(await useCase(world).execute(delivery())).toEqual(ACK);
      expect(world.api.calls).toHaveLength(0);
      const [rerouted] = await world.queue.receive(10);

      expect(rerouted?.message).toEqual(message('rec-1', { provider: GLOBEX }));
    });
  });

  describe('step 4: attempt validation', () => {
    it('acks a stale message for a never-started execution with attempt ≠ 1', async () => {
      expect(await useCase(world).execute(delivery({ attempt: 2 }))).toEqual(ACK);
      expect(world.api.calls).toHaveLength(0);
      expect(world.metrics.count('dispatch.message', { outcome: 'stale_message' })).toBe(1);
    });

    it('acks a stale message whose attempt does not follow the started ones', async () => {
      await seedExecution(world, () => retryScheduledAfterAttempt1(world, world.clock.now()));
      expect(await useCase(world).execute(delivery({ attempt: 1 }))).toEqual(ACK);
      expect(await useCase(world).execute(delivery({ attempt: 3 }))).toEqual(ACK);
      expect(world.api.calls).toHaveLength(0);
    });

    it('holds a redelivered in-progress attempt while the provider lease is still live', async () => {
      await seedExecution(world, () => inProgressSince(world, world.clock.now() - 1_000));
      await world.leases.acquire(ACME, 'someone-else', 10_000);
      const disposition = await useCase(world).execute(delivery({ attempt: 1 }, 2));

      expect(disposition).toEqual({ kind: 'hold', forMs: 10_000 });
      expect((await world.executions.find(ID))?.status).toBe('in_progress');
      expect(world.api.calls).toHaveLength(0);
    });

    it('recovers a redelivered in-progress attempt whose lease expired', async () => {
      await seedExecution(world, () => inProgressSince(world, world.clock.now() - 200_000));
      expect(await useCase(world).execute(delivery({ attempt: 1 }, 2))).toEqual(ACK);
      const execution = await world.executions.find(ID);

      expect(execution?.status).toBe('retry_scheduled');
      expect(execution?.lastAttempt?.outcome).toBe('interrupted');
      expect(world.api.calls).toHaveLength(0);
    });

    it('rests the provider while the interrupted call may still be running', async () => {
      const startedAt = world.clock.now() - world.policy.leaseTtlMs - 1_000;
      const callEnd =
        startedAt +
        world.policy.leaseTtlMs -
        world.policy.requestTimeoutMs +
        world.policy.downstreamMaxDurationMs;

      await seedExecution(world, () => inProgressSince(world, startedAt));
      expect(await useCase(world).execute(delivery({ attempt: 1 }, 2))).toEqual(ACK);

      expect(await world.health.get(ACME)).toMatchObject({
        blockedUntil: callEnd,
        blockReason: 'timeout_cooldown',
        consecutiveFailures: 0,
      });
      expect((await world.executions.find(ID))?.nextAttemptAt).toBeGreaterThanOrEqual(callEnd);
    });

    it('does not rest the provider once the interrupted call cannot be running', async () => {
      await seedExecution(world, () => inProgressSince(world, world.clock.now() - 200_000));
      await useCase(world).execute(delivery({ attempt: 1 }, 2));
      expect((await world.health.get(ACME)).blockedUntil).toBeNull();
    });

    it('rests the provider the open attempt called when the record has moved', async () => {
      world.catalog.upsert(record('rec-1', GLOBEX));
      await seedExecution(world, () =>
        inProgressSince(world, world.clock.now() - world.policy.leaseTtlMs - 1_000),
      );
      await useCase(world).execute(delivery({ attempt: 1, provider: GLOBEX }, 2));

      expect((await world.health.get(ACME)).blockReason).toBe('timeout_cooldown');
      expect((await world.health.get(GLOBEX)).blockedUntil).toBeNull();
    });

    it('acks an in-progress execution receiving a message for another attempt', async () => {
      await seedExecution(world, () => inProgressSince(world, world.clock.now() - 1_000));
      expect(await useCase(world).execute(delivery({ attempt: 2 }))).toEqual(ACK);
      expect((await world.executions.find(ID))?.status).toBe('in_progress');
    });
  });

  describe('step 5: provider paused', () => {
    beforeEach(async () => {
      await throttleProvider(world.health, ACME, world.clock.now() + 60_000);
    });

    it('holds for the remaining pause while the message has holds left', async () => {
      expect(await useCase(world).execute(delivery({}, 1))).toEqual({
        kind: 'hold',
        forMs: 60_000,
      });
      expect(world.api.calls).toHaveLength(0);
    });

    it('caps a hold at maxHoldMs', async () => {
      world = dispatchWorld({ policy: { maxHoldMs: 5_000 } });
      world.catalog.upsert(record('rec-1'));
      await throttleProvider(world.health, ACME, world.clock.now() + 60_000);
      expect(await useCase(world).execute(delivery())).toEqual({ kind: 'hold', forMs: 5_000 });
    });

    it('parks the execution without consuming an attempt after maxHoldsPerMessage', async () => {
      const disposition = await useCase(world).execute(
        delivery({}, world.policy.maxHoldsPerMessage),
      );

      expect(disposition).toEqual(ACK);
      expect((await world.executions.find(ID))?.toSnapshot()).toMatchObject({
        status: 'retry_scheduled',
        attemptsStarted: 0,
        nextAttemptAt: world.clock.now() + 60_000,
      });
      expect(world.api.calls).toHaveLength(0);
    });

    it('expires a never-started execution instead of parking it past the deadline', async () => {
      const deadline = world.calendar.deadlineOf(TODAY);

      await throttleProvider(world.health, ACME, deadline + 60_000);
      const disposition = await useCase(world).execute(
        delivery({}, world.policy.maxHoldsPerMessage),
      );

      expect(disposition).toEqual(ACK);
      expect((await world.executions.find(ID))?.toSnapshot()).toMatchObject({
        status: 'expired',
        attemptsStarted: 0,
      });
      expect(world.api.calls).toHaveLength(0);
    });

    it('expires a retry_scheduled execution whose provider pause ends at the deadline', async () => {
      await seedExecution(world, () => retryScheduledAfterAttempt1(world, world.clock.now()));
      const deadline = world.calendar.deadlineOf(TODAY);

      await throttleProvider(world.health, ACME, deadline);
      await useCase(world).execute(delivery({ attempt: 2 }, world.policy.maxHoldsPerMessage));
      expect((await world.executions.find(ID))?.toSnapshot()).toMatchObject({
        status: 'expired',
        attemptsStarted: 1,
      });
    });

    it('parks an existing retry_scheduled execution at the end of the pause', async () => {
      await seedExecution(world, () => retryScheduledAfterAttempt1(world, world.clock.now()));
      await useCase(world).execute(delivery({ attempt: 2 }, world.policy.maxHoldsPerMessage));
      expect((await world.executions.find(ID))?.toSnapshot()).toMatchObject({
        status: 'retry_scheduled',
        attemptsStarted: 1,
        nextAttemptAt: world.clock.now() + 60_000,
      });
    });
  });

  describe('step 6: lease', () => {
    it('holds on a lease conflict without calling', async () => {
      await world.leases.acquire(ACME, 'other-worker', 45_000);
      expect(await useCase(world).execute(delivery())).toEqual({
        kind: 'hold',
        forMs: world.policy.leaseConflictHoldMs,
      });
      expect(world.api.calls).toHaveLength(0);
      expect(world.metrics.count('dispatch.message', { outcome: 'lease_conflict' })).toBe(1);
    });
  });

  describe('step 6: lease that no longer covers a call', () => {
    const SLOW = 20_000;

    it('holds without opening an attempt when taking the lease was slow', async () => {
      const leases = world.leases;
      const process = new ProcessExecution({
        ...world,
        leases: {
          current: (provider) => leases.current(provider),
          release: (lease) => leases.release(lease),
          acquire: async (provider, owner, ttlMs) => {
            const lease = await leases.acquire(provider, owner, ttlMs);

            world.clock.advance(SLOW);

            return lease;
          },
        },
      });

      expect(await process.execute(delivery())).toEqual({
        kind: 'hold',
        forMs: world.policy.leaseConflictHoldMs,
      });
      expect(await world.executions.find(ID)).toBeNull();
      expect(await world.leases.current(ACME)).toBeNull();
      expect(world.api.calls).toHaveLength(0);
    });

    it('closes the open attempt without calling when saving it was slow', async () => {
      const executions = new RacingExecutionStore();

      executions.beforeNextSave = () => {
        world.clock.advance(SLOW);

        return Promise.resolve();
      };

      expect(await useCase(world, executions).execute(delivery())).toEqual(ACK);
      const execution = await executions.find(ID);

      expect(execution?.status).toBe('retry_scheduled');
      expect(execution?.lastAttempt?.outcome).toBe('interrupted');
      expect(world.api.calls).toHaveLength(0);
      expect((await world.health.get(ACME)).blockedUntil).toBeNull();
      expect(world.metrics.count('dispatch.message', { outcome: 'lease_expiring' })).toBe(1);
    });

    it('calls while the lease still covers the whole timeout', async () => {
      const executions = new RacingExecutionStore();

      executions.beforeNextSave = () => {
        world.clock.advance(world.policy.leaseTtlMs - world.policy.requestTimeoutMs);

        return Promise.resolve();
      };

      await useCase(world, executions).execute(delivery());
      expect(world.api.calls).toHaveLength(1);
    });
  });

  describe('step 7: optimistic concurrency', () => {
    it('releases the lease and holds when another writer saved first', async () => {
      const executions = new RacingExecutionStore();

      executions.beforeNextSave = async () => {
        await executions.save(inProgressSince(world, world.clock.now()));
      };

      const disposition = await useCase(world, executions).execute(delivery());

      expect(disposition).toEqual({ kind: 'hold', forMs: world.policy.staleHoldMs });
      expect(world.api.calls).toHaveLength(0);
      expect(await world.leases.current(ACME)).toBeNull();
    });

    it('acks and reports when the execution changed while the call was in flight', async () => {
      const executions = new RacingExecutionStore();
      const process = useCase(world, executions);

      world.api.setDefault(() => {
        executions.beforeNextSave = async () => {
          const current = await executions.find(ID);

          current?.expire(world.clock.now());
          if (current) await executions.save(current);
        };

        return { outcome: { kind: 'http', status: 200, body: 'x', durationMs: 1 } };
      });
      expect(await process.execute(delivery())).toEqual(ACK);
      expect((await executions.find(ID))?.status).toBe('expired');
      expect(world.metrics.count('dispatch.completion_lost')).toBe(1);
    });
  });

  describe('step 9: large responses', () => {
    it('stores a response above maxInlineResponseBytes in the PayloadStore', async () => {
      world = dispatchWorld({ policy: { maxInlineResponseBytes: 8 } });
      world.catalog.upsert(record('rec-1'));
      world.api.scriptForExecution(ID, {
        outcome: { kind: 'http', status: 200, body: 'a big response', durationMs: 1 },
      });
      await useCase(world).execute(delivery());
      const result = (await world.executions.find(ID))?.toSnapshot().result;

      expect(result?.body.kind).toBe('stored');
      if (result?.body.kind !== 'stored') return;

      expect(result.body.sizeBytes).toBe(14);
      const bytes = await world.payloads.get(result.body.ref);

      expect(new TextDecoder().decode(bytes ?? new Uint8Array())).toBe('a big response');
    });
  });

  describe('step 11: lease release', () => {
    it('releases the lease even when the API client throws', async () => {
      world.api.scriptForExecution(ID, { throws: new Error('socket exploded') });
      await expect(useCase(world).execute(delivery())).rejects.toThrow('socket exploded');
      expect(await world.leases.current(ACME)).toBeNull();
      expect((await world.executions.find(ID))?.status).toBe('in_progress');
    });

    it('acks a finished attempt even when the release fails', async () => {
      const leases = world.leases;
      const process = new ProcessExecution({
        ...world,
        leases: {
          current: (provider) => leases.current(provider),
          acquire: (provider, owner, ttlMs) => leases.acquire(provider, owner, ttlMs),
          release: () => Promise.reject(new Error('connection lost')),
        },
      });

      expect(await process.execute(delivery())).toEqual(ACK);
      expect((await world.executions.find(ID))?.status).toBe('succeeded');
      expect(world.logger.entries).toContainEqual(
        expect.objectContaining({ level: 'warn', message: 'provider lease release failed' }),
      );
    });
  });
});
