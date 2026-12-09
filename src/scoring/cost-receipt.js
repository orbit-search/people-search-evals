// Billing receipt parsing across Monid and all registered provider adapters.
import { asRecord, isValidChargeAmount } from '../providers/contract.js';
import { PROVIDER_LIST } from '../providers/registry.js';

/** @typedef {{ unit: 'usd' | 'credits', amount: number, pending?: boolean }} LookupCharge */

/** @param {URL} url @param {Headers} headers @param {unknown} payload @returns {LookupCharge | null} */
export function lookupCharge(url, headers, payload) {
  const body = asRecord(payload);
  if (url.hostname === 'api.monid.ai' && typeof body.status === 'string' &&
      ['COMPLETED', 'FAILED', 'BLOCKED', 'STOPPED', 'TIMED_OUT'].includes(body.status)) {
    const { currency, value } = asRecord(body.cost);
    return currency === 'USD' && isValidChargeAmount(value) ? { unit: 'usd', amount: value } : null;
  }
  for (const provider of PROVIDER_LIST) {
    if (!provider.parseCharge) continue;
    const charge = provider.parseCharge(url, headers, body);
    if (charge) return charge;
  }
  return null;
}
