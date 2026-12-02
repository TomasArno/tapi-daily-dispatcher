/**
 * Room after a process's own longest in-flight work for closing pools and clients before the
 * force exit. The orchestrator's stop timeout must exceed the resulting budget, or it kills the
 * process mid-attempt (ECS `stopTimeout`, compose `stop_grace_period`).
 */
export const SHUTDOWN_MARGIN_MS = 15_000;
