import type { ProviderId } from '../../../src/shared/kernel/index.js';
import { toBusinessDate, toProviderId } from '../../../src/shared/kernel/index.js';

export const TODAY = toBusinessDate('2026-11-30');
/** Epoch ms of midnight UTC at the start of `TODAY`; scenarios offset from it. */
export const DAY_START = Date.parse('2026-11-30T00:00:00Z');
export const ACME: ProviderId = toProviderId('acme');
/** Second provider of the scenarios, to show that providers are independent. */
export const GLOBEX: ProviderId = toProviderId('globex');
