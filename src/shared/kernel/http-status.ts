import { HTTP_STATUS_CLASS } from './constants/http-status.constants.js';
import type { HttpStatusClass } from './types/http-status.types.js';

/** True when the status falls inside the class's range (2xx, 3xx, 4xx or 5xx). */
export function isStatusInClass(status: number, statusClass: HttpStatusClass): boolean {
  return status >= statusClass.min && status <= statusClass.max;
}

/** True for a 2xx answer. */
export function isSuccessStatus(status: number): boolean {
  return isStatusInClass(status, HTTP_STATUS_CLASS.SUCCESS);
}
