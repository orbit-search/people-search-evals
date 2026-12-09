// Context.dev People Search & People Enrich provider definition.
import { EnrichmentError } from '../enrichment-error.js';
import { MAX_PROVIDER_PROFILES } from '../profile-limit.js';
import {
  asRecord, asText, defineProvider, isValidChargeAmount,
  personSummary, runSingleStep, sameNormalizedName, splitPersonName,
} from '../contract.js';

const API_BASE = 'https://api.context.dev/v1';

/** Build the Context.dev endpoint path and request payload for a lookup contact.
 * @param {import('../contract.js').LookupContact} contact */
export function contextDevRequest(contact) {
  if (contact.type === 'email') {
    return { path: '/people/enrich', body: { email: contact.value } };
  }
  if (contact.type === 'linkedin') {
    return { path: '/people/enrich', body: { social_urls: [contact.value] } };
  }
  if (contact.type === 'name' && contact.company) {
    const split = splitPersonName(contact.value);
    if (split) {
      return { path: '/people/enrich', body: { name: split, company: { name: contact.company } } };
    }
  }
  const query = contact.type === 'name' && contact.company
    ? `${contact.value} at ${contact.company}`
    : contact.value;
  return { path: '/people/search', body: { query, type: 'semantic', mode: 'fast' } };
}

/** @param {Record<string, unknown>} profile @returns {string} */
function contextPersonName(profile) {
  if (typeof profile.name === 'string') return asText(profile.name);
  const nameObj = asRecord(profile.name);
  return asText(nameObj.full) || [nameObj.first, nameObj.last].map(asText).filter(Boolean).join(' ');
}

/** @param {Record<string, unknown>} profile @returns {string} */
function contextPersonBio(profile) {
  const direct = asText(profile.bio) || asText(profile.description);
  if (direct) return direct;
  const currentRole = asRecord(profile.current_role);
  const searchRole = asRecord(profile.role);
  const title = asText(currentRole.title) || asText(searchRole.title);
  const company = asText(asRecord(currentRole.organization).name) || asText(asRecord(searchRole.company).name);
  return [title, company].filter(Boolean).join(' at ');
}

/** @param {import('../contract.js').SummarizeContext} ctx */
function summarizeContextDev({ contact, output, observeProfile, observeProfiles }) {
  const body = asRecord(output);

  // People Enrich response: `{ match: { status: 'candidate' | 'not_found', score, person } }`.
  if (body.match && typeof body.match === 'object' && !Array.isArray(body.match)) {
    const match = asRecord(body.match);
    if (match.status === 'not_found') return { status: 'no_match' };
    if (match.status !== 'candidate') throw new EnrichmentError('enrichment_invalid_response');
    const person = asRecord(match.person);
    const summary = personSummary(contextPersonName(person), contextPersonBio(person));
    if (!summary) return { status: 'no_match' };
    observeProfiles?.([{ name: summary.name, profile: person }]);
    observeProfile?.(match, person);
    return { status: 'matched', person: summary };
  }

  // People Search response: `{ results: [...] }`.
  if (Array.isArray(body.results)) {
    const candidates = body.results.slice(0, MAX_PROVIDER_PROFILES).flatMap((entry) => {
      const profile = asRecord(entry);
      const name = contextPersonName(profile);
      return name ? [{ name, profile }] : [];
    });
    observeProfiles?.(candidates);
    if (!candidates.length) return { status: 'no_match' };
    if (contact.type === 'description') return { status: 'ambiguous' };
    const qualifying = contact.type === 'name'
      ? candidates.filter(({ name }) => sameNormalizedName(name, contact.value))
      : candidates;
    if (!qualifying.length) return { status: 'no_match' };
    const [chosen] = qualifying;
    const summary = personSummary(chosen.name, contextPersonBio(chosen.profile));
    if (!summary) return { status: 'no_match' };
    observeProfile?.(chosen.profile, chosen.profile);
    return { status: 'matched', person: summary };
  }

  throw new EnrichmentError('enrichment_invalid_response');
}

export default defineProvider({
  id: 'contextdev',
  name: 'Context.dev',
  routing: 'direct',
  envKey: 'CONTEXT_DEV_API_KEY',
  logoExt: 'png',
  hideWhenUnconfigured: true,
  treatsWebmailAsNoMatch: true,
  supportedInputs: ['name', 'email', 'linkedin', 'description'],
  directory: {
    description: 'Search and enrich professional profiles with natural language or identity clues.',
    action: 'Read API docs',
    url: 'https://docs.context.dev/people/search',
  },
  pricing: {
    kind: 'credits',
    label: 'Context.dev Developer rate',
    url: 'https://www.context.dev/pricing',
    usdPerCredit: 0.002,
    matched: 10,
    no_match: 0,
    matchedByType: { email: 20, linkedin: 20 },
  },
  parseCharge(url, headers, body) {
    if (url.hostname !== 'api.context.dev') return null;
    if (url.pathname !== '/v1/people/search' && url.pathname !== '/v1/people/enrich') return null;
    const consumed = asRecord(body.key_metadata).credits_consumed;
    if (isValidChargeAmount(consumed)) return { unit: 'credits', amount: consumed };
    const header = headers.get('x-credits-used');
    if (header !== null && header.trim() !== '') {
      const parsed = Number(header);
      if (isValidChargeAmount(parsed)) return { unit: 'credits', amount: parsed };
    }
    return null;
  },
  async lookup({ contact, key, state, save, request }) {
    const req = contextDevRequest(contact);
    const step = await runSingleStep(
      state,
      save,
      () => request(`${API_BASE}${req.path}`, { Authorization: `Bearer ${key}` }, req.body, true),
      (error) => {
        if (contact.type === 'email' && error.code === 'enrichment_http_422' &&
            (!error.providerCode || ['FREE_EMAIL_DETECTED', 'DISPOSABLE_EMAIL_DETECTED'].includes(error.providerCode))) {
          return { status: 'webmail_unsupported' };
        }
        return null;
      },
    );
    if ('outcome' in step) return step.outcome;
    const result = summarizeContextDev({ contact, output: step.output });
    state.result = result;
    await save();
    return result;
  },
  summarize: summarizeContextDev,
  extractFields(profile, _ctx, { take, record, list, distinctValues, joinedLocation, linkedInUrl }) {
    const nameField = take('name');
    const nameObj = typeof nameField === 'object' && nameField !== null && !Array.isArray(nameField) ? record(nameField) : null;
    const fullName = nameObj
      ? (typeof nameObj.full === 'string' ? nameObj.full : undefined)
      : (typeof nameField === 'string' ? nameField : undefined);

    const loc = record(take('location'));
    const location = (typeof loc.display === 'string' && loc.display.trim())
      ? loc.display.trim()
      : joinedLocation(loc.city, loc.region, loc.country ?? loc.country_code);

    const currentRole = record(take('current_role'));
    const searchRole = record(take('role'));
    const title = currentRole.title ?? searchRole.title;
    const company = record(currentRole.organization).name ?? record(searchRole.company).name;

    const rawUrls = [...list(take('social_urls')), ...list(take('profiles'))];
    /** @type {string | undefined} */
    let linkedin;
    const otherSocials = [];
    for (const entry of rawUrls) {
      const li = linkedInUrl(entry);
      if (li && !linkedin) {
        linkedin = li;
      } else if (entry != null) {
        otherSocials.push(entry);
      }
    }
    const websites = list(take('website_urls'));

    return {
      Name: fullName,
      'First name': nameObj?.first,
      'Last name': nameObj?.last,
      Location: location,
      'Current role': title,
      Company: company,
      Bio: take('bio') ?? take('description'),
      Email: take('email'),
      'Profile photo': take('avatar_url'),
      'LinkedIn profile': linkedin,
      'Social handles': distinctValues(otherSocials, websites),
      'Work history': take('experience'),
      Education: take('education') ?? take('schools'),
    };
  },
  extractAdditionalFields(raw, { content, record }) {
    const orgDomain = record(record(raw.current_role).organization).domain;
    const searchDomain = record(record(raw.role).company).domain;
    return {
      'Employer domains': content(orgDomain ?? searchDomain),
    };
  },
});
