/** Redrive threshold of the local queue; production queues get theirs from infrastructure code. */
export const LOCAL_MAX_RECEIVE_COUNT = 10;

export const USAGE = `Usage: migrate
  Applies the database migrations. With SQS_ENDPOINT set (a local emulator) it also creates the
  queues; in AWS they come from infrastructure code.
  Exit codes: 0 done, 2 usage error, 3 failure.`;
