import type { HEARTBEAT_PROCESS } from '../constants/file-heartbeat.constants.js';

/** A process that writes a heartbeat file. */
export type HeartbeatProcess = (typeof HEARTBEAT_PROCESS)[keyof typeof HEARTBEAT_PROCESS];

/** What the heartbeat file holds: the oldest loop's last beat and how old it may get. */
export interface HeartbeatRecord {
  /** Epoch ms of the last beat of the loop that beat longest ago. */
  readonly oldestBeatAt: number;
  /** Oldest `oldestBeatAt` may be and still count as alive, in milliseconds. */
  readonly maxAgeMs: number;
}

/** Settings of a heartbeat. */
export interface FileHeartbeatOptions {
  /** How many loops beat; each must keep beating for the process to count as alive. */
  readonly loops: number;
  /** Oldest a loop's last beat may be, in milliseconds. */
  readonly maxAgeMs: number;
}
