import { loadEnvFileIfPresent } from '../../src/infrastructure/config/index.js';
import { toBusinessDate } from '../../src/shared/kernel/index.js';
import type { DemoConfig } from './types/demo.types.js';

/**
 * Reads .env and the environment into the demo's settings. The day summary is read straight from
 * the stack's Postgres at DATABASE_URL (or localhost on POSTGRES_PORT); the other host ports come
 * from MOCK_API_HOST_PORT and ELASTICMQ_PORT. The day is always today.
 */
export function loadDemoConfig(): DemoConfig {
  loadEnvFileIfPresent();

  return {
    mockUrl: `http://localhost:${process.env.MOCK_API_HOST_PORT ?? '4000'}`,
    sqsUrl: `http://localhost:${process.env.ELASTICMQ_PORT ?? '9324'}`,
    databaseUrl:
      process.env.DATABASE_URL ??
      `postgres://postgres:postgres@localhost:${process.env.POSTGRES_PORT ?? '5432'}/dispatcher`,
    timeLimitMs: Number(process.env.DEMO_TIME_LIMIT_MS ?? '180000'),
    date: toBusinessDate(new Date().toISOString().slice(0, 10)),
  };
}
