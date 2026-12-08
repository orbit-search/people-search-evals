import { EnrichmentError } from './enrichment-error.js';
import { normalizePersonName } from './monid-inputs.js';
import { MAX_PROVIDER_PROFILES } from './profile-limit.js';
import { linkedInProfile } from '../scoring/linkedin.js';

/** @typedef {'exa' | 'perplexity'} PeopleEngine */
/** @typedef {import('./monid-inputs.js').LookupContact} LookupContact */
/** @typedef {import('./provider-search.js').ReturnedProfile & {identity: string, companyMatches: boolean}} Candidate */

/** @param {string} provider @returns {provider is PeopleEngine} */
export function isPeopleEngine(provider) {
  return provider === 'exa' || provider === 'perplexity';
}

/** @param {PeopleEngine} provider @param {LookupContact} contact @param {string} key
 * @param {import('./provider-search.js').Request} request @returns {Promise<unknown>} */
export function peopleSearch(provider, contact, key, request) {
  const byEmail = contact.type === 'email';
  const query = !byEmail && contact.company ? contact.value + ' at ' + contact.company : contact.value;
  if (provider === 'exa') {
    return request('https://api.exa.ai/search', { 'x-api-key': key },
      { query, type: 'auto', category: 'people', numResults: MAX_PROVIDER_PROFILES,
        ...(byEmail ? { contents: { text: true } } : {}) }, true);
  }
  return request('https://api.perplexity.ai/search', { Authorization: 'Bearer ' + key },
    { query, search_type: 'people', max_results: MAX_PROVIDER_PROFILES }, true);
}

/** @param {unknown} value @returns {Record<string, unknown>} */
function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : {};
}

/** @param {unknown} value @returns {string} */
function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** @param {Record<string, unknown>} row @param {string} company @returns {Candidate[]} */
function exaCandidates(row, company) {
  if (!Array.isArray(row.entities)) return [];
  return row.entities.flatMap((entry) => {
    const entity = record(entry);
    const props = record(entity.properties);
    const name = text(props.name);
    if (entity.type !== 'person' || !name) return [];
    const role = Array.isArray(props.workHistory) && props.workHistory.map(record).find((role) => {
      const dates = record(role.dates);
      return text(dates.from) && !dates.to && (!company || normalizePersonName(text(record(role.company).name)) === company);
    });
    return [{
      identity: text(entity.id) || text(row.url), name, companyMatches: Boolean(role),
      profile: { ...props, sourceUrl: row.url, ...(role ? { company: record(role.company).name, role: role.title } : {}) },
    }];
  });
}

/** @param {Record<string, unknown>} row @param {string} company @returns {Candidate[]} */
function perplexityCandidates(row, company) {
  // People Search exposes a profile title, URL, and snippet. Only the title identifies its subject.
  const [name, headline = ''] = text(row.title).split('|').map((part) => part.trim());
  const url = linkedInProfile(text(row.url));
  if (!name || !url) return [];
  const value = normalizePersonName(headline);
  const companyMatches = value === company || value.endsWith(' at ' + company);
  return [{ identity: url, name, companyMatches, profile: { ...row, name, url } }];
}

/** @param {Candidate} candidate @param {Record<string, unknown>} row @param {string} email */
function hasContactEmail(candidate, row, email) {
  const profile = candidate.profile;
  const addresses = [profile.email, profile.workEmail, ...(Array.isArray(profile.emails) ? profile.emails : [])];
  if (addresses.some(address => text(address).toLowerCase() === email)) return true;

  // Attribute a page-level contact line only to a single profile on that page.
  if (Array.isArray(row.entities) && row.entities.filter(entity => record(entity).type === 'person').length !== 1) return false;
  const content = text(row.snippet) || text(row.text);
  const contactLines = content.matchAll(/(?:^|\n)\s*(?:work email|email(?: address)?|contact me at)\s*[:：]?\s*([^\s<>]+@[^\s<>]+)/gi);
  return Array.from(contactLines).some(([, address]) => address.replace(/[.,;]+$/, '').toLowerCase() === email);
}

/** @param {PeopleEngine} provider @param {LookupContact} contact @param {unknown} payload
 * @param {import('./provider-search.js').ObserveProfiles} [observe] @returns {import('./provider-search.js').RankedResult} */
export function peopleSearchMatch(provider, contact, payload, observe) {
  const rows = record(payload).results;
  if (!Array.isArray(rows) || rows.some((row) => !text(record(row).url))) {
    throw new EnrichmentError('enrichment_invalid_response');
  }
  const company = normalizePersonName(contact.company ?? '');
  const name = normalizePersonName(contact.value);
  const candidates = rows.flatMap((value) => {
    const row = record(value);
    const profiles = provider === 'exa' ? exaCandidates(row, company) : perplexityCandidates(row, company);
    return contact.type === 'email'
      ? profiles.filter(candidate => hasContactEmail(candidate, row, contact.value.trim().toLowerCase()))
      : profiles;
  });
  observe?.(candidates);
  // A ranked person is a candidate for a description, without an identifier to confirm.
  if (contact.type === 'description') return { status: candidates.length ? 'ambiguous' : 'no_match' };
  const qualified = contact.type === 'email' ? candidates : candidates.filter((candidate) =>
    normalizePersonName(candidate.name) === name && (!contact.company || (company && candidate.companyMatches)));
  const matches = new Map(qualified.map((candidate) => [candidate.identity, candidate]));
  if (!matches.size) return { status: 'no_match' };
  const [match] = matches.values();
  return { status: 'matched', name: match.name, profile: match.profile, evidence: match.profile,
    summary: text(match.profile.role) || text(match.profile.title) };
}
