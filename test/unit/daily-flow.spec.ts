import { describe, expect, it } from 'vitest';
import type { QueryRecord } from '../../src/catalog/index.js';
import type { CallOutcome } from '../../src/dispatch/index.js';
import {
  DrainInbox,
  ProcessExecution,
  PumpDueRetries,
  RecoverStuckExecutions,
} from '../../src/dispatch/index.js';
import type { FakeResponse } from '../../src/infrastructure/in-memory/index.js';
import { PlanDueSlots } from '../../src/planning/index.js';
import { ReconcileDay } from '../../src/reconciliation/index.js';
import { executionIdOf, toProviderId, toRecordId } from '../../src/shared/kernel/index.js';
import { DAY_START, TODAY, dispatchWorld } from '../support/dispatch-world.js';

const MINUTE = 60_000;
const WORKERS = 4;
const PROVIDERS = ['steady', 'flaky', 'throttled', 'picky'].map(toProviderId);

const http = (status: number, extra: Partial<Extract<CallOutcome, { kind: 'http' }>> = {}) => ({
  outcome: { kind: 'http', status, body: '{"ok":true}', durationMs: 800, ...extra } as CallOutcome,
  latencyMs: 800,
});

/** Deterministic API behaviour per provider: failures that must be retried, paused, or failed. */
function respond(request: {
  provider: string;
  attempt: number;
  idempotencyKey: string;
}): FakeResponse {
  switch (request.provider) {
    case 'flaky':
      return request.attempt === 1 ? http(502) : http(200);
    case 'throttled':
      return request.attempt === 1 ? http(429, { retryAfterMs: 90_000 }) : http(200);
    case 'picky':
      return request.idempotencyKey.startsWith('rec-003:') ? http(422) : http(200);
    default:
      return http(200);
  }
}

describe('a business day over the in-memory adapters', () => {
  it('ends every record terminal with no overlapping provider calls (I1, I5)', async () => {
    const world = dispatchWorld({ startAt: DAY_START, seed: 2026 });
    const records: QueryRecord[] = Array.from({ length: 600 }, (_, i) => ({
      id: toRecordId(`rec-${String(i).padStart(3, '0')}`),
      provider: PROVIDERS[i % PROVIDERS.length] ?? toProviderId('steady'),
      endpoint: `/v1/q/${i}`,
      body: '{}',
    }));

    for (const record of records) world.catalog.upsert(record);
    world.api.setDefault(respond);

    const plan = new PlanDueSlots({ ...world, options: { pageSize: 5, maxRunMs: 50_000 } });
    const pump = new PumpDueRetries({ ...world, options: { batchSize: 10 } });
    const recover = new RecoverStuckExecutions({ ...world, options: { batchSize: 10 } });
    const drain = new DrainInbox({
      inbox: world.queue,
      processor: new ProcessExecution(world),
      logger: world.logger,
      metrics: world.metrics,
      options: { waitMs: 0 },
    });

    const deadline = world.calendar.deadlineOf(TODAY);

    for (let tick = DAY_START; tick < deadline; tick += MINUTE) {
      if (world.clock.now() < tick) world.clock.set(tick);

      await plan.execute();
      await pump.execute();
      await recover.execute();

      for (let round = 0; round < 50; round++) {
        const received = await Promise.all(Array.from({ length: WORKERS }, () => drain.runOnce()));

        if (received.every((count) => count === 0)) break;
      }
    }

    expect(world.api.overlappingCalls()).toEqual([]);
    expect(world.api.calls.length).toBeGreaterThanOrEqual(records.length);

    for (const record of records) {
      const execution = await world.executions.find(executionIdOf(record.id, TODAY));

      expect(execution?.isTerminal, `${record.id} ended ${execution?.status ?? 'missing'}`).toBe(
        true,
      );
    }

    const summary = await world.executions.summarize(TODAY);

    expect(summary.byStatus.failed).toBe(1);
    expect(summary.byStatus.succeeded).toBe(records.length - 1);
    expect(world.queue.deadLetters()).toEqual([]);

    world.clock.set(deadline);
    const report = await new ReconcileDay({
      ...world,
      options: { pageSize: 10, missingSampleSize: 5, leaseTtlMs: world.policy.leaseTtlMs },
    }).execute(TODAY);

    expect(report).toMatchObject({ missing: { count: 0 }, completionRate: 1, expiredNow: 0 });
  });
});
