import {
  HEARTBEAT_PROCESS,
  SystemClock,
  heartbeatPath,
  isHeartbeatFresh,
} from '../../infrastructure/system/index.js';

// Container health check of the planner process: exit 0 while its loop keeps ticking.
process.exit(isHeartbeatFresh(heartbeatPath(HEARTBEAT_PROCESS.PLANNER), new SystemClock()) ? 0 : 1);
