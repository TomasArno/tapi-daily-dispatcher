/**
 * How the records of a catalog are spread over providers: evenly, or Zipf-skewed so a few
 * providers hold most of them. The seed CLI, the simulator and the capacity calculator share it.
 */
export const SKEW_KIND = {
  UNIFORM: 'uniform',
  ZIPF: 'zipf',
} as const;
