/**
 * Room after a process's own longest in-flight work for closing pools and clients before the
 * force exit. The orchestrator's stop timeout must exceed the resulting budget, or it kills the
 * process mid-attempt (ECS `stopTimeout`, compose `stop_grace_period`).
 */
export const SHUTDOWN_MARGIN_MS = 15_000;

/** Ops API budget. Fastify's close drains in-flight requests, each bounded by the statement timeout. */
export const OPS_API_SHUTDOWN_BUDGET_MS = 15_000;
