/** Processes without an HTTP port that prove they are alive through a heartbeat file. */
export const HEARTBEAT_PROCESS = { WORKER: 'worker', PLANNER: 'planner' } as const;

/** Heartbeat file name parts, inside the OS temp directory, e.g. `tapi-dispatcher-worker.heartbeat`. */
export const HEARTBEAT_FILE = { PREFIX: 'tapi-dispatcher-', SUFFIX: '.heartbeat' } as const;

/** Suffix of the file a beat is written to before it is renamed over the real one. */
export const PENDING_SUFFIX = '.pending';
