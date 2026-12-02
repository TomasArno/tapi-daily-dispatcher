import type { Execution } from '../../domain/execution.js';
import { applyInterruptedCall, interruptedCallEnd } from '../../domain/provider-health.js';
import type { ProcessExecutionDeps } from './types/process-execution.types.js';
import { updateProviderHealth } from './update-provider-health.js';

/**
 * Rests the provider an interrupted attempt called, before the execution is released for its
 * retry: the call may still be running in the API. Nothing is written once that can no longer be,
 * which is the usual case for stuck recovery. Returns false when the health could not be saved,
 * and then the caller must leave the execution as it is and come back later.
 */
export async function coolInterruptedProvider(
  deps: Pick<ProcessExecutionDeps, 'health' | 'policy'>,
  execution: Execution,
  now: number,
): Promise<boolean> {
  const startedAt = execution.lastAttempt?.startedAt;

  if (startedAt === undefined || interruptedCallEnd(startedAt, deps.policy) <= now) return true;

  const saved = await updateProviderHealth(deps.health, execution.provider, (current) =>
    applyInterruptedCall(current, startedAt, now, deps.policy),
  );

  return saved.ok;
}
