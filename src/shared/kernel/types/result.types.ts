/** Outcome of an operation that can fail in an expected way: a value or an error, never a throw. */
export type Result<T, E> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };
