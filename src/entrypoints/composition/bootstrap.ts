import type { ConfigOf, ProcessName } from '../../infrastructure/config/index.js';
import {
  EXIT_INVALID_CONFIG,
  NODE_ENV_KEY,
  PRODUCTION_ENV,
} from './constants/bootstrap.constants.js';
import {
  formatConfigProblems,
  loadConfig,
  loadEnvFileIfPresent,
} from '../../infrastructure/config/index.js';

/**
 * Reads `.env` only outside production. The production image (`NODE_ENV=production`) takes its
 * configuration from the real environment.
 */
export function loadEnvFileOutsideProduction(
  env: Readonly<Record<string, string | undefined>> = process.env,
  load: () => void = loadEnvFileIfPresent,
): void {
  if (env[NODE_ENV_KEY] === PRODUCTION_ENV) return;

  load();
}

/**
 * Process start-up: read `.env` when present and not in production (real variables win),
 * validate, and refuse to start with a message that lists every problem (R24). A bad configuration
 * is a deployment error, so it exits cleanly instead of crashing.
 */
export function loadConfigOrExit<P extends ProcessName>(processName: P): ConfigOf<P> {
  loadEnvFileOutsideProduction();
  const result = loadConfig(processName, process.env);

  if (!result.ok) {
    process.stderr.write(`${formatConfigProblems(processName, result.error)}\n`);
    process.exit(EXIT_INVALID_CONFIG);
  }

  return result.value;
}
