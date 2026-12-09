// Firecrawl Alexandria provider definition (Firecrawl Agent v2 with Alexandria data exchange enabled).
import { EnrichmentError } from '../enrichment-error.js';
import { MAX_PROVIDER_PROFILES } from '../profile-limit.js';
import {
  asRecord, asText, defineProvider, isValidChargeAmount,
  personSummary, runAsyncJob, sameNormalizedName,
} from '../contract.js';

const API_BASE = 'https://api.firecrawl.dev/v2';
const DEFAULT_MAX_CREDITS = 250;

export const FIRECRAWL_PERSON_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    profiles: {
      type: 'array',
      description: `Up to ${MAX_PROVIDER_PROFILES} matching people found, ordered most relevant first. Return an empty array if no matching person is found.`,
      items: {
        type: 'object',
        properties: {
          full_name: { type: 'string', description: 'Full name of the person' },
          headline: { type: 'string', description: 'Short professional headline' },
          bio: { type: 'string', description: 'Concise professional bio or summary' },
          current_role: { type: 'string', description: 'Current job title' },
          company: { type: 'string', description: 'Current employer or organization' },
          company_domain: { type: 'string', description: 'Current employer website domain' },
          location: { type: 'string', description: 'City, state/region, and country' },
          emails: { type: 'array', items: { type: 'string' }, description: 'Verified work or personal email addresses' },
          phones: { type: 'array', items: { type: 'string' }, description: 'Public phone numbers' },
          linkedin_url: { type: 'string', description: 'Verified LinkedIn profile URL' },
          social_urls: { type: 'array', items: { type: 'string' }, description: 'Other public social or personal profile URLs' },
          avatar_url: { type: 'string', description: 'Public profile photo URL' },
          work_history: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                company: { type: 'string' },
                start_date: { type: 'string' },
                end_date: { type: 'string' },
              },
            },
          },
          education: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                school: { type: 'string' },
                degree: { type: 'string' },
                field_of_study: { type: 'string' },
                dates: { type: 'string' },
              },
            },
          },
          certifications: { type: 'array', items: { type: 'string' } },
          languages: { type: 'array', items: { type: 'string' } },
          achievements: { type: 'array', items: { type: 'string' } },
          public_work: { type: 'array', items: { type: 'string' }, description: 'Notable publications, papers, projects, or repositories' },
          sources: { type: 'array', items: { type: 'string' }, description: 'Source URLs backing this profile' },
        },
        required: ['full_name'],
      },
    },
  },
  required: ['profiles'],
});

/** Build the Firecrawl Agent + Alexandria request payload for a lookup contact.
 * @param {import('../contract.js').LookupContact} contact */
export function firecrawlRequest(contact) {
  let target;
  switch (contact.type) {
    case 'email':
      target = `the person with email address ${contact.value}`;
      break;
    case 'phone':
      target = `the person with phone number ${contact.value}`;
      break;
    case 'linkedin':
      target = `the person with LinkedIn profile ${contact.value}`;
      break;
    case 'handle':
      target = `the person with social handle @${contact.value.replace(/^@/, '')}`;
      break;
    case 'address':
      target = `the person associated with street address ${contact.value}`;
      break;
    case 'description':
      target = `up to ${MAX_PROVIDER_PROFILES} real people matching this description: ${contact.value}`;
      break;
    default:
      target = contact.company
        ? `${contact.value} at ${contact.company}`
        : contact.value;
      break;
  }
  const prompt = `Find and enrich ${target}. Use connected Alexandria people/data providers and public web sources. Return structured profile details only for verified matching people, or an empty profiles array if no match is found.`;
  return {
    prompt,
    model: 'spark-2',
    exchange: { enabled: true },
    maxCredits: DEFAULT_MAX_CREDITS,
    schema: FIRECRAWL_PERSON_SCHEMA,
  };
}

/** @param {Record<string, unknown>} profile @returns {string} */
function firecrawlBio(profile) {
  return asText(profile.bio) || asText(profile.headline) ||
    [asText(profile.current_role), asText(profile.company)].filter(Boolean).join(' at ');
}

/** @param {import('../contract.js').SummarizeContext} ctx */
function summarizeFirecrawl({ contact, output, observeProfile, observeProfiles }) {
  const body = asRecord(output);
  if (body.status !== 'completed') return { status: 'incomplete' };
  const data = asRecord(body.data);
  const rawList = Array.isArray(data.profiles)
    ? data.profiles
    : (asText(data.full_name) || asText(data.name)) ? [data] : [];

  const candidates = rawList.slice(0, MAX_PROVIDER_PROFILES).flatMap((entry) => {
    const profile = asRecord(entry);
    const name = asText(profile.full_name) || asText(profile.name);
    return name ? [{ name, profile }] : [];
  });
  observeProfiles?.(candidates);
  if (!candidates.length) return { status: 'no_match' };
  if (contact.type === 'description') return { status: 'ambiguous' };

  const qualifying = contact.type === 'name' && !contact.company
    ? candidates.filter(({ name }) => sameNormalizedName(name, contact.value))
    : candidates;
  if (!qualifying.length) return { status: 'no_match' };

  const [chosen] = qualifying;
  const summary = personSummary(chosen.name, firecrawlBio(chosen.profile));
  if (!summary) return { status: 'no_match' };
  observeProfile?.(body, chosen.profile);
  return { status: 'matched', person: summary };
}

export default defineProvider({
  id: 'firecrawl',
  name: 'Firecrawl Alexandria',
  routing: 'direct',
  envKey: 'FIRECRAWL_API_KEY',
  logoExt: 'png',
  hideWhenUnconfigured: true,
  supportedInputs: ['name', 'email', 'phone', 'linkedin', 'description', 'handle', 'address'],
  directory: {
    description: 'Research people across live web pages and Alexandria structured data providers.',
    action: 'Read API docs',
    url: 'https://docs.firecrawl.dev/features/alexandria',
  },
  pricing: {
    kind: 'credits',
    label: 'Firecrawl Standard rate',
    url: 'https://www.firecrawl.dev/pricing',
    usdPerCredit: 99 / 100000,
    no_match: 0,
  },
  parseCharge(url, _headers, body) {
    if (url.hostname !== 'api.firecrawl.dev' || !url.pathname.startsWith('/v2/agent/')) return null;
    if (body.status !== 'completed' && body.status !== 'failed') return null;
    if (isValidChargeAmount(body.creditsUsed)) return { unit: 'credits', amount: body.creditsUsed };
    const exchangeCredits = asRecord(body.exchange).creditsUsed;
    return isValidChargeAmount(exchangeCredits) ? { unit: 'credits', amount: exchangeCredits } : null;
  },
  async lookup({ contact, key, state, save, request }) {
    const headers = { Authorization: `Bearer ${key}` };
    const output = await runAsyncJob(state, save, {
      submit: () => request(`${API_BASE}/agent`, headers, firecrawlRequest(contact), true),
      poll: (taskId) => request(`${API_BASE}/agent/${encodeURIComponent(taskId)}`, headers),
      readTaskId: (snapshot) => asText(snapshot.id),
      resolve: async (snapshot, _taskId, submitted) => {
        const status = asText(snapshot.status);
        if (status === 'completed') return snapshot;
        if (submitted && !status) return 'pending';
        if (['processing', 'pending', 'queued', 'running'].includes(status)) return 'pending';
        throw new EnrichmentError('enrichment_search_failed');
      },
    });
    const result = summarizeFirecrawl({ contact, output });
    state.result = result;
    await save();
    return result;
  },
  summarize: summarizeFirecrawl,
  extractFields(_profile, _ctx, { take, list, distinctValues, linkedInUrl }) {
    const directLinkedIn = linkedInUrl(take('linkedin_url'));
    const rawSocials = list(take('social_urls'));
    /** @type {string | undefined} */
    let linkedin = directLinkedIn;
    const otherSocials = [];
    for (const entry of rawSocials) {
      const li = linkedInUrl(entry);
      if (li && !linkedin) linkedin = li;
      else if (entry != null) otherSocials.push(entry);
    }
    return {
      Name: take('full_name') ?? take('name'),
      Location: take('location'),
      'Current role': take('current_role'),
      Company: take('company'),
      Bio: take('bio') ?? take('headline'),
      Email: distinctValues(take('emails'), take('email')),
      'Phone number': distinctValues(take('phones'), take('phone')),
      'LinkedIn profile': linkedin,
      'Social handles': distinctValues(otherSocials),
      'Work history': take('work_history'),
      Education: take('education'),
      Certifications: take('certifications'),
      Languages: take('languages'),
      'Profile photo': take('avatar_url'),
      Achievements: take('achievements'),
      'Public work': take('public_work'),
    };
  },
  extractAdditionalFields(raw, { content }) {
    return {
      'Employer domains': content(raw.company_domain),
      'Personal life': content(raw.languages),
      Sources: content(raw.sources),
    };
  },
});
