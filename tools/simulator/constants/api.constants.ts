/** The ways the internal API can answer a call; each is also a field of `OutcomeMix`. */
export const ANSWER_KIND = {
  SUCCESS: 'success',
  BAD_REQUEST: 'badRequest',
  UNAUTHORIZED: 'unauthorized',
  THROTTLED: 'throttled',
  SERVER_ERROR: 'serverError',
  UNAVAILABLE: 'unavailable',
  HANG: 'hang',
  NETWORK_ERROR: 'networkError',
} as const;

/** The answers the internal API can give, in the order of `OutcomeMix` weights. */
export const MIX_KEYS = [
  ANSWER_KIND.SUCCESS,
  ANSWER_KIND.BAD_REQUEST,
  ANSWER_KIND.UNAUTHORIZED,
  ANSWER_KIND.THROTTLED,
  ANSWER_KIND.SERVER_ERROR,
  ANSWER_KIND.UNAVAILABLE,
  ANSWER_KIND.HANG,
  ANSWER_KIND.NETWORK_ERROR,
] as const;

/** Body of a successful answer; the simulator never reads it. */
export const BODY = '{"ok":true}';
