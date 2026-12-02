import {
  HEARTBEAT_PROCESS,
  SystemClock,
  heartbeatPath,
  isHeartbeatFresh,
} from '../../infrastructure/system/index.js';

// Container health check of the worker: exit 0 while every loop keeps beating.
process.exit(isHeartbeatFresh(heartbeatPath(HEARTBEAT_PROCESS.WORKER), new SystemClock()) ? 0 : 1);
