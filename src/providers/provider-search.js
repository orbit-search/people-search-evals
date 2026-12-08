import { MAX_PROVIDER_PROFILES } from './profile-limit.js';
import { EnrichmentError } from './enrichment-error.js';
import { normalizePersonName } from './monid-inputs.js';

/** @typedef {import('./monid-inputs.js').LookupContact} LookupContact */
/** @typedef {{taskId?: string, submitting?: boolean}} SearchProgress */
/** @typedef {(url: string, headers: Record<string, string>, body?: object, paid?: boolean) => Promise<unknown>} Request */
/** @typedef {{name: string, profile: Record<string, unknown>}} ReturnedProfile */
/** @typedef {(profiles: ReturnedProfile[]) => void} ObserveProfiles */
/** @typedef {{status: 'no_match' | 'ambiguous' | 'incomplete'} | {status: 'matched', name: string, summary: string, evidence: object, profile: Record<string, unknown>}} RankedResult */

/** @param {unknown} value @returns {Record<string, unknown>} */
function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value) : {};
}

/** @param {unknown} value @returns {string} */
function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** @param {string} provider @param {string} type @returns {boolean} */
export function supportsRankedSearch(provider, type) {
  return ((provider === 'pearch' || provider === 'sixtyfour') && (type === 'name' || type === 'description')) ||
    (provider === 'sixtyfour' && type === 'linkedin');
}

/** @param {LookupContact} contact @returns {object} */
function sixtyfourQuery({ type, value, company }) {
  if (type === 'description') return { query: value, max_results: MAX_PROVIDER_PROFILES, wait_seconds: 0 };
  if (type === 'linkedin') {
    return {
      // Sixtyfour default intelligence tier (1 credit) with full structured profile fields.
      person: { linkedin_url: value }, tier: 'low', wait_seconds: 0,
      fields: {
        fullName: 'Full name on the supplied LinkedIn profile',
        currentPosition: 'Current job title',
        currentCompany: 'Current employer',
        locationName: 'Public profile location',
        summary: 'Public professional bio',
        linkedinUrl: 'Verified LinkedIn profile URL',
        email: 'Verified work or personal email address if available, otherwise null',
        phone: 'Phone number if publicly listed, otherwise null',
        workHistory: 'List of past and current work roles with company, title, and dates',
        education: 'List of schools, degrees, and dates',
        certifications: 'Professional certifications if listed, otherwise null',
        socialProfiles: 'Other public social profile URLs (GitHub, X/Twitter, personal site) if available, otherwise null',
        languages: 'Languages spoken if listed, otherwise null',
      },
    };
  }
  const filters = [{ match_phrase: { fullName: value } }];
  if (company) filters.push({ nested: {
    path: 'currentCompanies',
    query: { match_phrase: { 'currentCompanies.company.name': company } },
  } });
  return { filters: { query: { bool: { filter: filters } } }, max_results: MAX_PROVIDER_PROFILES, wait_seconds: 0 };
}

/** @param {LookupContact} contact @returns {object} */
function pearchQuery({ type, value, company }) {
  const search = type === 'name' ? { search_requirements: [
    { search_requirement: `Full name is ${value}`, must_have: true },
    ...(company ? [{ search_requirement: `Currently works at ${company}`, must_have: true }] : []),
  ] } : { query: value };
  return { ...search, limit: MAX_PROVIDER_PROFILES, type: 'pro', insights: true, reveal_emails: true, reveal_phones: true, async: true };
}

/** @param {string} provider @param {LookupContact} contact @param {string} key @param {SearchProgress} progress
 * @param {() => Promise<void>} save @param {Request} request @returns {Promise<unknown>} */
export async function runRankedSearch(provider, contact, key, progress, save, request) {
  const sixtyfour = provider === 'sixtyfour';
  const origin = sixtyfour ? 'https://api.sixtyfour.ai' : 'https://api.pearch.ai';
  const headers = sixtyfour ? { 'x-api-key': key } : { Authorization: `Bearer ${key}` };
  const statusPath = sixtyfour ? '/v1/jobs/' : '/v2/search/status/';
  const intelligence = sixtyfour && contact.type === 'linkedin';
  const submitted = !progress.taskId;
  let snapshot;
  if (progress.taskId) {
    snapshot = record(await request(origin + statusPath + encodeURIComponent(progress.taskId), headers));
  } else {
    if (progress.submitting) throw new EnrichmentError('enrichment_submission_unknown');
    progress.submitting = true;
    await save();
    try {
      const path = intelligence ? '/v1/people/intelligence' : sixtyfour ? '/v1/people/search' : '/v2/search';
      snapshot = record(await request(origin + path, headers,
        sixtyfour ? sixtyfourQuery(contact) : pearchQuery(contact), true));
    } catch (error) {
      if (error instanceof EnrichmentError && error.code === 'enrichment_http_429') {
        progress.submitting = false;
        await save();
      }
      throw error;
    }
    if (!sixtyfour && snapshot.status === 'Done') return snapshot;
    const id = text(sixtyfour ? snapshot.job_id : snapshot.task_id);
    if (!id) throw new EnrichmentError('enrichment_invalid_response');
    progress.taskId = id;
    await save();
  }

  const status = snapshot.status;
  if (sixtyfour && status === 'succeeded') {
    if (intelligence) return snapshot;
    return request(origin + statusPath + encodeURIComponent(progress.taskId) + '/items', headers);
  }
  if (!sixtyfour && status === 'completed') return snapshot;
  if (['queued', 'running', 'pending', 'processing'].includes(text(status)) || (submitted && !sixtyfour && !status)) {
    throw new EnrichmentError('enrichment_pending', true);
  }
  throw new EnrichmentError('enrichment_search_failed');
}

/** @param {string} provider @param {LookupContact} contact @param {unknown} payload
 * @param {ObserveProfiles} [observeProfiles] @returns {RankedResult} */
export function rankedProfile(provider, contact, payload, observeProfiles) {
  const body = record(payload);
  const sixtyfour = provider === 'sixtyfour';
  if (sixtyfour && contact.type === 'linkedin') {
    if (body.status !== 'succeeded') return { status: 'incomplete' };
    const profile = record(body.result);
    if (!Object.hasOwn(profile, 'fullName')) return { status: 'incomplete' };
    const name = text(profile.fullName);
    if (!name) return { status: 'no_match' };
    return { status: 'matched', name, summary: text(profile.summary), evidence: { searchProfile: profile }, profile };
  }
  const search = body.status === 'completed' && !sixtyfour ? record(body.result) : body;
  const rows = sixtyfour ? search.items : search.search_results;
  if (!Array.isArray(rows) || (!sixtyfour && search.status !== 'Done') ||
      (sixtyfour && rows.some((item) => record(item).status !== 'succeeded'))) return { status: 'incomplete' };
  if (!rows.length) return { status: 'no_match' };

  const profiles = rows.map((item) => {
    const profile = record(record(item)[sixtyfour ? 'result' : 'profile']);
    const name = sixtyfour ? text(profile.fullName) : [profile.first_name, profile.middle_name, profile.last_name].map(text).filter(Boolean).join(' ');
    return { profile, name };
  });
  observeProfiles?.(profiles.filter(({ name }) => name));
  if (profiles.some(({ name }) => !name)) return { status: 'incomplete' };
  const candidates = contact.type === 'name'
    ? profiles.filter(({ name }) => normalizePersonName(name) === normalizePersonName(contact.value)) : profiles;
  if (!candidates.length) return { status: 'no_match' };
  const [{ profile, name }] = candidates;
  const summary = sixtyfour ? text(profile.summary) || text(profile.headline) : text(profile.summary) || text(profile.title);
  return { status: 'matched', name, summary, evidence: sixtyfour ? { searchProfile: profile } : { profile }, profile };
}
