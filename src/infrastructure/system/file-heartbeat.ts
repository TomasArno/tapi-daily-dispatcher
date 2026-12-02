import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Clock, Logger } from '../../shared/kernel/index.js';
import { describeError } from '../../shared/kernel/index.js';
import { HEARTBEAT_FILE, PENDING_SUFFIX } from './constants/file-heartbeat.constants.js';
import { heartbeatRecordSchema } from './schemas/file-heartbeat.schemas.js';
import type {
  FileHeartbeatOptions,
  HeartbeatProcess,
  HeartbeatRecord,
} from './types/file-heartbeat.types.js';

/**
 * Liveness for a process with no HTTP port (the worker, the planner). Each loop beats after every
 * iteration; the file holds the last beat of the loop that beat longest ago, so one hung loop
 * among several is enough to turn the process unhealthy. The container health check reads it. A
 * loop that keeps failing still beats, because restarting would not fix a dead dependency; that
 * case is for the error metrics. The file also carries its own age limit, derived from the
 * process's timeouts, so the health check needs no configuration.
 */
export class FileHeartbeat {
  private readonly beats: number[];
  private writeFailed = false;

  constructor(
    private readonly path: string,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly options: FileHeartbeatOptions,
  ) {
    // Every loop starts as just beaten: one that never finishes its first iteration still ages.
    this.beats = Array.from({ length: options.loops }, () => clock.now());
  }

  /**
   * Records that one loop made progress. Best effort: a file that cannot be written (a read-only
   * root filesystem) is logged once and never stops the loop; the health check will then report
   * it, which is the right signal for a deployment mistake.
   */
  beat(loop: number): void {
    this.beats[loop] = this.clock.now();
    const record: HeartbeatRecord = {
      oldestBeatAt: Math.min(...this.beats),
      maxAgeMs: this.options.maxAgeMs,
    };

    try {
      // Write then rename: a reader never sees a half-written file.
      const pending = `${this.path}${PENDING_SUFFIX}`;

      writeFileSync(pending, JSON.stringify(record));
      renameSync(pending, this.path);
    } catch (error) {
      if (this.writeFailed) return;

      this.writeFailed = true;
      this.logger.warn('heartbeat file could not be written', describeError(error));
    }
  }
}

/** True when the heartbeat file exists and its oldest beat is within its own age limit. */
export function isHeartbeatFresh(path: string, clock: Clock): boolean {
  try {
    const parsed = heartbeatRecordSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));

    return parsed.success && clock.now() - parsed.data.oldestBeatAt <= parsed.data.maxAgeMs;
  } catch {
    return false;
  }
}

/** Where a process writes its heartbeat and its container health check reads it. */
export function heartbeatPath(process: HeartbeatProcess): string {
  return join(tmpdir(), `${HEARTBEAT_FILE.PREFIX}${process}${HEARTBEAT_FILE.SUFFIX}`);
}
