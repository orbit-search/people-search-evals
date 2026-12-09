import { EnrichmentError } from './enrichment-error.js';
import {
  ENRICHMENT_PROVIDER_NAMES,
  getProvider,
  providerSupportsInput,
} from './registry.js';

export { EnrichmentError } from './enrichment-error.js';

export const providerNames = ENRICHMENT_PROVIDER_NAMES;

/** @param {string} provider @param {string} type @returns {boolean} */
export function supportsPersonLookup(provider, type) {
  if (provider === 'orbit') return false;
  return providerSupportsInput(provider, type);
}

export class Enrichment {
  constructor(keys = {}, monid, fetcher = fetch) {
    this.keys = keys;
    this.monid = monid;
    this.fetch = fetcher;
  }

  async request(url, headers, body, paid = false) {
    let response;
    try {
      response = await this.fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: { ...headers, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      throw new EnrichmentError(paid ? 'enrichment_submission_unknown' : 'enrichment_network_error', !paid);
    }
    if (!response.ok) {
      let providerCode;
      if (response.status === 422) {
        const errBody = await response.json().catch(() => null);
        if (errBody && typeof errBody === 'object' && typeof errBody.error_code === 'string') {
          providerCode = errBody.error_code;
        }
      } else {
        // Body cleanup must not hide a known HTTP outcome, especially a no-match 404.
        await response.body?.cancel().catch(() => {});
      }
      const error = new EnrichmentError(
        `enrichment_http_${response.status}`,
        response.status === 429 || (!paid && response.status >= 500),
        providerCode,
      );
      const retryAfter = response.headers.get('retry-after');
      const delay = /^\d+$/.test(retryAfter ?? '') ? Number(retryAfter) : (Date.parse(retryAfter ?? '') - Date.now()) / 1000;
      error.retryAfter = Number.isFinite(delay) ? Math.max(0, delay) : 0;
      throw error;
    }
    try { return await response.json(); }
    catch { throw new EnrichmentError('enrichment_invalid_response'); }
  }

  async lookup(provider, contact, state, save, beforeRequest) {
    const def = getProvider(provider);
    if (!def || def.routing === 'orbit') throw new EnrichmentError('enrichment_unknown_provider');
    if (!['email', 'phone', 'name', 'linkedin', 'description', 'handle', 'address'].includes(contact.type) ||
        typeof contact.value !== 'string' || !contact.value.trim() ||
        (contact.type === 'phone' && !/^\+[1-9]\d{1,14}$/.test(contact.value)) ||
        (contact.type === 'email' && (contact.value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.value)))) {
      throw new EnrichmentError('enrichment_invalid_contact');
    }
    if (state.result) return state.result;
    if (!supportsPersonLookup(provider, contact.type)) return { status: 'unsupported' };
    if (def.routing === 'monid') {
      if (!this.monid) return { status: 'not_configured' };
      await beforeRequest?.();
      return this.monid.lookupProvider(provider, contact, state, save);
    }
    const key = this.keys[provider];
    if (!key) return { status: 'not_configured' };
    if (!def.lookup) throw new EnrichmentError('enrichment_unknown_provider');
    await beforeRequest?.();
    return def.lookup({ contact, key, state, save, request: this.request.bind(this) });
  }
}

/** @param {string} provider @param {import('./monid-inputs.js').LookupContact} contact @param {unknown} output
 * @param {(evidence: unknown, profile: Record<string, unknown>) => void} [observeProfile]
 * @param {import('./provider-search.js').ObserveProfiles} [observeProfiles]
 * @returns {import('./contract.js').LookupOutcome} */
export function summarizeEnrichment(provider, contact, output, observeProfile, observeProfiles) {
  const def = getProvider(provider);
  if (!def?.summarize) throw new EnrichmentError('enrichment_invalid_response');
  return def.summarize({ contact, output, observeProfile, observeProfiles });
}
