import { buildMockApi } from './app.js';

/** Starts the mock API on `MOCK_API_PORT` (default 4000) and closes it on SIGTERM / SIGINT. */
async function main(): Promise<void> {
  const port = Number(process.env.MOCK_API_PORT ?? '4000');
  const seed = Number(process.env.MOCK_API_SEED ?? '1');

  const app = buildMockApi({ seed });

  await app.listen({ port, host: '0.0.0.0' });
  console.log(`mock internal API listening on :${port} (seed ${seed})`);

  /** Closes the server and exits, so the container stops cleanly. */
  const stop = (): void => {
    void app.close().then(() => process.exit(0));
  };

  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

await main();
