import { MAX_PROVIDER_PROFILES } from './profile-limit.js';
/** @typedef {{type: string, value: string, company?: string}} LookupContact */
/** @typedef {{endpoint: string, input: {queryParams: Record<string, string | number>} | {body: Record<string, unknown>}}} MonidLookup */

const supported = {
  apollo: ['email', 'linkedin', 'name', 'description'],
  hunterio: ['email', 'linkedin'],
  pdl: ['email', 'phone', 'name', 'linkedin', 'description', 'handle', 'address'],
  datalegion: ['email', 'phone', 'linkedin', 'name', 'description', 'address'],
  contactout: ['email', 'phone', 'linkedin', 'name', 'description'],
};

/** @param {string} provider @param {string} type @returns {boolean} */
export function supportsMonidLookup(provider, type) {
  if (!Object.hasOwn(supported, provider)) return false;
  return supported[provider].includes(type);
}

/** @param {string} text @returns {string} */
export function normalizePersonName(text) {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** @param {string} provider @param {LookupContact} contact @returns {MonidLookup | null} */
export function monidLookup(provider, { type, value, company }) {
  if (!supportsMonidLookup(provider, type)) return null;
  const key = type === 'linkedin' ? 'linkedin_url' : type;
  const identity = { [key]: value };
  if (provider === 'apollo') {
    if (type === 'description') return { endpoint: '/mixed_people/api_search', input: { queryParams: { q_keywords: value, per_page: MAX_PROVIDER_PROFILES } } };
    return { endpoint: '/people/match', input: { queryParams: { ...identity, ...(company && type === 'name' ? { organization_name: company } : {}) } } };
  }
  if (provider === 'hunterio') {
    return { endpoint: '/people/find', input: { queryParams: type === 'linkedin' ? { linkedin_handle: value.slice(value.lastIndexOf('/') + 1) } : identity } };
  }
  if (provider === 'pdl') {
    if (type === 'description' || type === 'handle' || type === 'address') {
      const query = type === 'description' ? { match: { summary: value } }
        : { term: { [type === 'address' ? 'location_street_address' : 'twitter_username']: value.toLowerCase() } };
      return { endpoint: '/v5/person/search', input: { body: { query, size: MAX_PROVIDER_PROFILES } } };
    }
    if (type === 'name' && !company) {
      return { endpoint: '/v5/person/search', input: { body: { query: { term: { full_name: normalizePersonName(value) } }, size: MAX_PROVIDER_PROFILES } } };
    }
    const fields = type === 'linkedin' ? { profile: value } : identity;
    return { endpoint: '/v5/person/enrich', input: { body: { ...fields, ...(type === 'name' ? { company } : {}), min_likelihood: 6, include_if_matched: true } } };
  }
  if (provider === 'datalegion' && type === 'address') {
    return { endpoint: '/person/search/base/pii', input: { body: { es_query: { term: { 'locations.street_address': value.toLowerCase() } }, limit: MAX_PROVIDER_PROFILES } } };
  }
  if (provider === 'datalegion' && type === 'description') {
    return { endpoint: '/person/discover/base/no-pii', input: { body: { query: value, limit: MAX_PROVIDER_PROFILES } } };
  }
  if (provider === 'datalegion' && type === 'name' && !company) {
    return { endpoint: '/person/search/base/no-pii', input: { body: { es_query: { query: { term: { full_name: normalizePersonName(value) } } }, limit: MAX_PROVIDER_PROFILES } } };
  }
  if (provider === 'contactout' && (type === 'description' || (type === 'name' && !company))) {
    return { endpoint: '/v1/people/search/work-email', input: { body: { [type === 'name' ? 'name' : 'keyword']: value, page_size: MAX_PROVIDER_PROFILES } } };
  }
  const contactFields = type === 'name' ? { full_name: value, company: provider === 'contactout' ? [company] : company }
    : provider === 'datalegion' && type === 'linkedin' ? { social_url: value } : identity;
  if (provider === 'datalegion') {
    return { endpoint: '/person/enrich/base/no-pii', input: { body: { ...contactFields, min_confidence: 'high' } } };
  }
  return { endpoint: '/v1/people/enrich/work-email', input: { body: contactFields } };
}
