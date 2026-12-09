// Pearch provider definition (direct profile lookup and ranked async search).
import { EnrichmentError } from '../enrichment-error.js';
import { asRecord, asText, defineProvider, isValidChargeAmount, personSummary, runSingleStep } from '../contract.js';
import { rankedProfile, runRankedSearch, supportsRankedSearch } from '../provider-search.js';

/** @param {import('../contract.js').SummarizeContext} ctx */
function summarizePearch({ contact, output, observeProfile, observeProfiles }) {
  if (supportsRankedSearch('pearch', contact.type)) {
    const match = rankedProfile('pearch', contact, output, observeProfiles);
    if (match.status !== 'matched') return { status: match.status };
    observeProfile?.(match.evidence, match.profile);
    return {
      status: 'matched',
      person: { name: match.name.slice(0, 150), bio: match.summary.slice(0, 300) || 'No short bio available.' },
    };
  }
  const profile = asRecord(asRecord(output).profile);
  const found = personSummary(
    [profile.first_name, profile.middle_name, profile.last_name].map(asText).filter(Boolean).join(' '),
    asText(profile.summary) || profile.title,
  );
  if (!found) throw new EnrichmentError('enrichment_invalid_response');
  observeProfile?.(output, profile);
  return { status: 'matched', person: found };
}

export default defineProvider({
  id: 'pearch',
  name: 'Pearch',
  routing: 'direct',
  envKey: 'PEARCH_API_KEY',
  logoExt: 'png',
  supportedInputs: ['name', 'email', 'linkedin', 'description'],
  directory: {
    description: 'Find candidates by describing the experience you need.',
    action: 'Start trial',
    url: 'https://platform.pearch.ai/login?intent=trial&redirect=/dashboard',
  },
  pricing: {
    kind: 'credits',
    label: 'Pearch Scale with Us upper published rate',
    url: 'https://pearch.ai/pricing',
    usdPerCredit: 0.03,
    matched: 7,
    no_match: 0,
    matchedByType: { name: 1, linkedin: 1, description: 1 },
  },
  parseCharge(url, _headers, body) {
    if (url.hostname !== 'api.pearch.ai' || !url.pathname.startsWith('/v2/search')) return null;
    const result = body.status === 'completed' ? asRecord(body.result) : body;
    return result.status === 'Done' && isValidChargeAmount(result.credits_charged)
      ? { unit: 'credits', amount: result.credits_charged } : null;
  },
  async lookup({ contact, key, state, save, request }) {
    if (supportsRankedSearch('pearch', contact.type)) {
      const output = await runRankedSearch('pearch', contact, key, state, save, request);
      const result = summarizePearch({ contact, output });
      state.result = result;
      await save();
      return result;
    }
    const step = await runSingleStep(
      state,
      save,
      () => {
        const identity = contact.type === 'linkedin'
          ? { docid: contact.value.slice(contact.value.lastIndexOf('/') + 1) }
          : { email: contact.value };
        const query = new URLSearchParams({
          ...identity, with_profile: 'true', reveal_emails: 'true', reveal_phones: 'true', high_freshness: 'true',
        });
        return request(`https://api.pearch.ai/v1/profile?${query}`, { Authorization: `Bearer ${key}` }, undefined, true);
      },
      (error) => (error.code === 'enrichment_http_404' ? { status: 'no_match' } : null),
    );
    if ('outcome' in step) return step.outcome;
    const result = summarizePearch({ contact, output: step.output });
    state.result = result;
    await save();
    return result;
  },
  summarize: summarizePearch,
  extractFields(_profile, _ctx, { take, list, record, sectionValue, linkedInHandleValue, emailValues, distinctValues, namedValues }) {
    const history = take('experiences');
    const roles = list(history).flatMap((group) => list(record(group).company_roles));
    const current = roles.map(record).find((role) => role.is_current_experience === true);
    return {
      'First name': take('first_name'),
      'Middle name': take('middle_name'),
      'Last name': take('last_name'),
      Location: take('location'),
      'Current role': take('title'),
      Company: current?.company,
      Bio: take('summary') ?? take('insights'),
      'Work history': Array.isArray(history) ? history.flatMap((group) => sectionValue(group, 'company_roles') ?? []) : history,
      Education: take('educations'),
      'LinkedIn profile': linkedInHandleValue(take('linkedin_slug')),
      'Profile photo': take('picture_url'),
      Certifications: take('certifications'),
      Languages: take('languages'),
      Email: emailValues(
        take('emails'), 'email',
        distinctValues(take('best_personal_email'), take('personal_emails')),
        take('best_business_email'), take('business_emails'),
      ),
      'Phone number': distinctValues(take('phone_numbers')),
      'Social handles': namedValues({
        GitHub: distinctValues(take('github_handle'), take('github_url'), take('github', 'url')),
      }),
      Achievements: take('awards'),
      'Public work': namedValues({ Publications: take('publications'), Patents: take('patents') }),
    };
  },
  extractAdditionalFields(raw, { content }) {
    return { 'Personal life': content(raw.languages) };
  },
});
