/** Redrive threshold of the local queue; production queues get theirs from infrastructure code. */
export const LOCAL_MAX_RECEIVE_COUNT = 10;

export const USAGE = `Usage: migrate
  Applies the database migrations and creates the queues.
  Exit codes: 0 done, 2 usage error, 3 failure.`;
