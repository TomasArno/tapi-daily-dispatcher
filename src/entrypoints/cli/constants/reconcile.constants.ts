export const CLI_SERVICE = 'reconcile-cli';

export const USAGE = `Usage: reconcile [<YYYY-MM-DD>] [--json]
  Reports how the business day went (today's business date when omitted). Once the day is
  over it also expires whatever is still open.
  Exit codes: 0 done, 2 usage error, 3 failure.`;
