import { loadEnvFileIfPresent } from '../../src/infrastructure/config/index.js';
import type { DemoConfig } from './types/demo.types.js';

/**
 * Reads .env and the environment into the demo's settings. Host ports come from MOCK_API_HOST_PORT,
 * ELASTICMQ_PORT and OPS_API_HOST_PORT; the day is always today.
 */
export function loadDemoConfig(): DemoConfig {
  loadEnvFileIfPresent();

  return {
    mockUrl: `http://localhost:${process.env.MOCK_API_HOST_PORT ?? '4000'}`,
    sqsUrl: `http://localhost:${process.env.ELASTICMQ_PORT ?? '9324'}`,
    opsUrl: `http://localhost:${process.env.OPS_API_HOST_PORT ?? '8080'}`,
    opsKey: process.env.OPS_API_KEY ?? 'demo-ops-key-0123456789',
    timeLimitMs: Number(process.env.DEMO_TIME_LIMIT_MS ?? '180000'),
    date: new Date().toISOString().slice(0, 10),
  };
}
