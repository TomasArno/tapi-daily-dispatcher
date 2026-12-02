import type { LOG_LEVEL } from '../constants/log-level.constants.js';

/** Severity of a log entry. */
export type LogLevel = (typeof LOG_LEVEL)[keyof typeof LOG_LEVEL];
