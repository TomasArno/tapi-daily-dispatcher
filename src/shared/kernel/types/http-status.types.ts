import type { HTTP_STATUS_CLASS } from '../constants/http-status.constants.js';

/** One status class of RFC 9110: an inclusive range of codes. */
export type HttpStatusClass = (typeof HTTP_STATUS_CLASS)[keyof typeof HTTP_STATUS_CLASS];
