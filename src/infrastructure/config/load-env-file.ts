import { NODE_ERROR_CODE } from './constants/env.constants.js';

/**
 * Loads `.env` into process.env when the file exists. Variables that are already set win (CI and
 * containers set their own), which is what Node's `process.loadEnvFile` does.
 */
export function loadEnvFileIfPresent(path = '.env'): void {
  try {
    process.loadEnvFile(path);
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined;

    if (code !== NODE_ERROR_CODE.NOT_FOUND) throw error;
  }
}
