import { EnrichmentError } from './enrichment-error.js';
import { supportsMonidLookup } from './monid-inputs.js';
import { isPeopleEngine, peopleSearch, peopleSearchMatch } from './people-search.js';
import { rankedProfile, runRankedSearch, supportsRankedSearch } from './provider-search.js';

export { EnrichmentError } from './enrichment-error.js';

const record = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const string = (value) => typeof value === 'string' ? value.trim() : '';
export const providerNames = {
  apollo: 'Apollo', hunterio: 'Hunter', pdl: 'People Data Labs',
  sixtyfour: 'Sixtyfour', pearch: 'Pearch',
  datalegion: 'Data Legion', contactout: 'ContactOut',
  exa: 'Exa', perplexity: 'Perplexity',
};
const monidProviders = ['apollo', 'hunterio', 'pdl', 'datalegion', 'contactout'];

/** @param {string} provider @param {string} type @returns {boolean} */
export function supportsPersonLookup(provider, type) {
  return (isPeopleEngine(provider) && (type === 'name' || type === 'description')) ||
    supportsMonidLookup(provider, type) || supportsRankedSearch(provider, type) ||
    (provider === 'sixtyfour' && (type === 'email' || type === 'phone')) ||
    (provider === 'pearch' && (type === 'email' || type === 'linkedin'));
}

function person(name, bio) {
  name = string(name);
  return name ? { name: name.slice(0, 150), bio: string(bio).replace(/\s+/g, ' ').slice(0, 300) || 'No short bio available.' } : null;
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
        method: body ? 'POST' : 'GET', headers: { ...headers, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error', signal: AbortSignal.timeout(25_000),
      });
    } catch { throw new EnrichmentError(paid ? 'enrichment_submission_unknown' : 'enrichment_network_error', !paid); }
    if (!response.ok) {
      // Body cleanup must not hide a known HTTP outcome, especially a no-match 404.
      await response.body?.cancel().catch(() => {});
      throw new EnrichmentError(`enrichment_http_${response.status}`, response.status === 429 || (!paid && response.status >= 500));
    }
    try { return await response.json(); }
    catch { throw new EnrichmentError('enrichment_invalid_response'); }
  }

  async lookup(provider, contact, state, save) {
    if (!Object.hasOwn(providerNames, provider)) throw new EnrichmentError('enrichment_unknown_provider');
    if (!['email', 'phone', 'name', 'linkedin', 'description', 'handle', 'address'].includes(contact.type) ||
        typeof contact.value !== 'string' || !contact.value.trim() ||
        (contact.type === 'phone' && !/^\+[1-9]\d{1,14}$/.test(contact.value)) ||
        (contact.type === 'email' && (contact.value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.value)))) {
      throw new EnrichmentError('enrichment_invalid_contact');
    }
    if (state.result) return state.result;
    if (!supportsPersonLookup(provider, contact.type)) return { status: 'unsupported' };
    if (monidProviders.includes(provider)) {
      if (!this.monid) return { status: 'not_configured' };
      return this.monid.lookupProvider(provider, contact, state, save);
    }
    const key = this.keys[provider];
    if (!key) return { status: 'not_configured' };
    if (supportsRankedSearch(provider, contact.type)) {
      const output = await runRankedSearch(provider, contact, key, state, save, this.request.bind(this));
      state.result = summarizeEnrichment(provider, contact, output);
      await save();
      return state.result;
    }
    let output;
    if (provider === 'sixtyfour' && state.taskId) {
      const job = record(await this.request(`https://api.sixtyfour.ai/job-status/${encodeURIComponent(state.taskId)}`, { 'x-api-key': key }));
      if (['pending', 'queued', 'running', 'processing'].includes(job.status)) throw new EnrichmentError('enrichment_pending', true);
      if (job.status !== 'completed') throw new EnrichmentError('enrichment_search_failed');
      output = job.result;
    } else {
      // Paid reads can be charged too. Never replay a submission whose outcome was lost.
      if (state.submitting) throw new EnrichmentError('enrichment_submission_unknown');
      state.submitting = true;
      await save();
      try {
        if (isPeopleEngine(provider)) {
          output = await peopleSearch(provider, contact, key, this.request.bind(this));
        } else if (provider === 'sixtyfour') {
          const task = record(await this.request(`https://api.sixtyfour.ai/reverse-${contact.type}-async`, { 'x-api-key': key }, { lead: { [contact.type]: contact.value } }, true));
          if (!string(task.task_id)) throw new EnrichmentError('enrichment_invalid_response');
          state.taskId = task.task_id;
          await save();
          throw new EnrichmentError('enrichment_pending', true);
        } else {
          const identity = contact.type === 'linkedin' ? { docid: contact.value.slice(contact.value.lastIndexOf('/') + 1) } : { email: contact.value };
          const query = new URLSearchParams({ ...identity, with_profile: 'true', reveal_emails: 'false', reveal_phones: 'false', high_freshness: 'false' });
          output = await this.request(`https://api.pearch.ai/v1/profile?${query}`, { Authorization: `Bearer ${key}` }, undefined, true);
        }
      } catch (error) {
        if (error instanceof EnrichmentError && error.code === 'enrichment_http_429') {
          state.submitting = false;
          await save();
          error.retryable = true;
        }
        if (provider === 'pearch' && error instanceof EnrichmentError && error.code === 'enrichment_http_404') {
          state.result = { status: 'no_match' };
          await save();
          return state.result;
        }
        throw error;
      }
    }
    state.result = summarizeEnrichment(provider, contact, output);
    await save();
    return state.result;
  }
}

/** @param {string} provider @param {import('./monid-inputs.js').LookupContact} contact @param {unknown} output
 * @param {(evidence: unknown, profile: Record<string, unknown>) => void} [observeProfile]
 * @param {import('./provider-search.js').ObserveProfiles} [observeProfiles]
 * @returns {{status: 'matched', person: {name: string, bio: string}} | {status: 'no_match' | 'ambiguous' | 'redacted' | 'incomplete'}} */
export function summarizeEnrichment(provider, contact, output, observeProfile, observeProfiles) {
  let found;
  if (isPeopleEngine(provider) || supportsRankedSearch(provider, contact.type)) {
    const match = isPeopleEngine(provider) ? peopleSearchMatch(provider, contact, output, observeProfiles)
      : rankedProfile(provider, contact, output, observeProfiles);
    if (match.status !== 'matched') return { status: match.status };
    observeProfile?.(match.evidence, match.profile);
    return { status: 'matched', person: { name: match.name.slice(0, 150), bio: match.summary.slice(0, 300) || 'No short bio available.' } };
  }
  let profile = record(output);
  if (provider === 'sixtyfour') {
    output = profile;
    const error = output[`reverse_${contact.type}_error`];
    if (error === 'No data found') return { status: 'no_match' };
    if (error !== null) throw new EnrichmentError('enrichment_invalid_response');
    found = person(string(output.reverse_fullname) || [output.reverse_firstname, output.reverse_lastname].map(string).filter(Boolean).join(' '),
      string(output.reverse_summary) || string(output.reverse_headline) || [output.reverse_title, output.reverse_company_name].map(string).filter(Boolean).join(' at '));
  } else if (provider === 'pearch') {
    profile = record(profile.profile);
    found = person([profile.first_name, profile.middle_name, profile.last_name].map(string).filter(Boolean).join(' '), string(profile.summary) || profile.title);
  }
  if (!found) throw new EnrichmentError('enrichment_invalid_response');
  observeProfile?.(output, profile);
  return { status: 'matched', person: found };
}
