import { spawnSync } from 'node:child_process';

/** Runs `docker compose` with the given arguments and returns its exit code (1 if it was killed). */
export function compose(args: string[], options: { quiet?: boolean } = {}): number {
  console.log(`\n$ docker compose ${args.join(' ')}`);
  const result = spawnSync('docker', ['compose', ...args], {
    stdio: options.quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit',
  });

  return result.status ?? 1;
}

/** Runs `docker compose` and ends the demo with exit code 1 when it fails. */
export function mustCompose(args: string[]): void {
  if (compose(args) !== 0) {
    console.error(`docker compose ${args.join(' ')} failed`);
    process.exit(1);
  }
}
