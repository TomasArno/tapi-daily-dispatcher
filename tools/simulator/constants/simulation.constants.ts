import { MINUTE } from './time.constants.js';

/** Safety net for idle workers; the doorbell normally wakes them much earlier. */
export const IDLE_WAIT_MS = 5 * MINUTE;

/** Deliveries after which the simulated queue sets a message aside as a dead letter. */
export const MAX_RECEIVE_COUNT = 10;
