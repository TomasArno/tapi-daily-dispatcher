import { toProviderId } from '../../../src/shared/kernel/index.js';

export const ACME = toProviderId('acme');
/** A second provider, to prove that leases are independent per provider. */
export const GLOBEX = toProviderId('globex');
