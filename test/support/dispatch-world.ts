import type { QueryRecord } from '../../src/catalog/index.js';
import type {
  DispatchPolicy,
  ExecutionMessage,
  ProviderHealthStore,
} from '../../src/dispatch/index.js';
import { BLOCK_REASON, DEFAULT_DISPATCH_POLICY } from '../../src/dispatch/index.js';
import {
  CapturingLogger,
  CapturingMetrics,
  FakeClock,
  FakeInternalApiClient,
  InMemoryExecutionStore,
  InMemoryFifoQueue,
  InMemoryPayloadStore,
  InMemoryPlannerStateStore,
  InMemoryProviderHealthStore,
  InMemoryProviderLeaseStore,
  InMemoryQueryCatalog,
  SeededRandom,
} from '../../src/infrastructure/in-memory/index.js';
import type { ProviderId, RecordId } from '../../src/shared/kernel/index.js';
import { businessCalendar, toRecordId } from '../../src/shared/kernel/index.js';
import { ACME, DAY_START, TODAY } from './constants/dispatch-world.constants.js';
import type { WorldOptions } from './types/dispatch-world.types.js';

export { ACME, DAY_START, GLOBEX, TODAY } from './constants/dispatch-world.constants.js';
export type { DispatchWorld, WorldOptions } from './types/dispatch-world.types.js';

/**
 * Builds a dispatch scenario with every port wired to its in-memory adapter. All adapters share
 * one FakeClock, so tests move time with `clock.advance` and nothing waits on the wall clock.
 */
export function dispatchWorld(options: WorldOptions = {}) {
  const policy: DispatchPolicy = { ...DEFAULT_DISPATCH_POLICY, ...options.policy };
  const clock = new FakeClock(options.startAt ?? DAY_START + 10 * 3_600_000);
  const random = new SeededRandom(options.seed ?? 42);

  return {
    policy,
    clock,
    random,
    logger: new CapturingLogger(),
    metrics: new CapturingMetrics(),
    calendar: businessCalendar(0),
    catalog: new InMemoryQueryCatalog(),
    executions: new InMemoryExecutionStore(),
    queue: new InMemoryFifoQueue({
      clock,
      visibilityTimeoutMs: policy.queueVisibilityTimeoutMs,
      maxReceiveCount: 10,
    }),
    leases: new InMemoryProviderLeaseStore(clock),
    health: new InMemoryProviderHealthStore(),
    api: new FakeInternalApiClient({ clock, advance: (ms) => clock.advance(ms) }),
    payloads: new InMemoryPayloadStore(),
    plannerState: new InMemoryPlannerStateStore(),
  };
}

/** A catalog record with a fixed endpoint pattern and a body that carries a fake secret. */
export function record(
  id: string,
  provider: ProviderId = ACME,
  body = '{"secret":"s3"}',
): QueryRecord {
  return { id: toRecordId(id), provider, endpoint: `/v1/query/${id}`, body };
}

/** An execution message for a record on `TODAY`, first attempt, on ACME unless overridden. */
export function message(
  recordId: string,
  overrides: Partial<ExecutionMessage> = {},
): ExecutionMessage {
  return {
    recordId: toRecordId(recordId),
    provider: ACME,
    businessDate: TODAY,
    attempt: 1,
    ...overrides,
  };
}

/** Brands a raw string as a record id, for scenarios that build ids by hand. */
export const rid = (raw: string): RecordId => toRecordId(raw);

/** Blocks a provider until `until` the way a 429 does, so a test can start from a paused provider. */
export async function throttleProvider(
  health: ProviderHealthStore,
  provider: ProviderId,
  until: number,
): Promise<void> {
  const current = await health.get(provider);

  await health.save({ ...current, blockedUntil: until, blockReason: BLOCK_REASON.THROTTLED });
}
