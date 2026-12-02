/** The switch that is refused on a database that is not local. */
export const TRUNCATE_FLAG = '--truncate';

export const USAGE = `Usage: seed [--records N] [--providers N] [--skew uniform|zipf:<s>] [--seed N] [--truncate]
  --records    rows to insert into public.queries (default 1000)
  --providers  number of providers (default 8)
  --skew       share of rows per provider: uniform, or zipf:<s> where the first provider is largest
  --seed       PRNG seed; the same seed and options give the same rows (default 1)
  --truncate   empty public.queries first; refused unless the database host is local
  Exit codes: 0 done, 2 usage error (or refused: database not local), 3 failure.`;
