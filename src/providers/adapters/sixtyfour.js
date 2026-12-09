// Sixtyfour provider definition (direct reverse async lookup, ranked search, and LinkedIn intelligence).
import { EnrichmentError } from '../enrichment-error.js';
import { asRecord, asText, defineProvider, isValidChargeAmount, personSummary, runSingleStep } from '../contract.js';
import { rankedProfile, runRankedSearch, supportsRankedSearch } from '../provider-search.js';

/** @param {import('../contract.js').SummarizeContext} ctx */
function summarizeSixtyfour({ contact, output, observeProfile, observeProfiles }) {
  if (supportsRankedSearch('sixtyfour', contact.type)) {
    const match = rankedProfile('sixtyfour', contact, output, observeProfiles);
    if (match.status !== 'matched') return { status: match.status };
    observeProfile?.(match.evidence, match.profile);
    return {
      status: 'matched',
      person: { name: match.name.slice(0, 150), bio: match.summary.slice(0, 300) || 'No short bio available.' },
    };
  }
  const profile = asRecord(output);
  const error = profile[`reverse_${contact.type}_error`];
  if (error === 'No data found') return { status: 'no_match' };
  if (error !== null) throw new EnrichmentError('enrichment_invalid_response');
  const found = personSummary(
    asText(profile.reverse_fullname) || [profile.reverse_firstname, profile.reverse_lastname].map(asText).filter(Boolean).join(' '),
    asText(profile.reverse_summary) || asText(profile.reverse_headline) || [profile.reverse_title, profile.reverse_company_name].map(asText).filter(Boolean).join(' at '),
  );
  if (!found) throw new EnrichmentError('enrichment_invalid_response');
  observeProfile?.(profile, profile);
  return { status: 'matched', person: found };
}

export default defineProvider({
  id: 'sixtyfour',
  name: 'Sixtyfour',
  routing: 'direct',
  envKey: 'SIXTYFOUR_API_KEY',
  logoExt: 'svg',
  supportedInputs: ['name', 'email', 'phone', 'linkedin', 'description'],
  directory: {
    description: 'Research people and organizations with identity intelligence APIs.',
    action: 'Book a demo',
    url: 'https://www.sixtyfour.ai/demo',
  },
  pricing: {
    kind: 'credits',
    label: 'Sixtyfour public top-up rate',
    url: 'https://www.sixtyfour.ai/blog/people-research-mcp-server#what-does-it-cost',
    usdPerCredit: 0.3,
    matched: 0.5,
    no_match: 0,
    matchedByType: { phone: 3, name: 0.1, linkedin: 1, description: 0.1 },
  },
  parseCharge(url, _headers, body) {
    if (url.hostname !== 'api.sixtyfour.ai') return null;
    if (url.pathname.startsWith('/job-status/') && body.status === 'completed') {
      const credits = body.charge_credits ?? asRecord(body.result).cost_credits;
      return isValidChargeAmount(credits) ? { unit: 'credits', amount: credits } : null;
    }
    if ((url.pathname.startsWith('/v1/jobs/') || ['/v1/people/search', '/v1/people/intelligence'].includes(url.pathname)) &&
        typeof body.status === 'string' && ['succeeded', 'failed', 'canceled'].includes(body.status)) {
      return isValidChargeAmount(body.charge_credits) ? { unit: 'credits', amount: body.charge_credits } : null;
    }
    return null;
  },
  async lookup({ contact, key, state, save, request }) {
    if (supportsRankedSearch('sixtyfour', contact.type)) {
      const output = await runRankedSearch('sixtyfour', contact, key, state, save, request);
      const result = summarizeSixtyfour({ contact, output });
      state.result = result;
      await save();
      return result;
    }
    let output;
    if (typeof state.taskId === 'string' && state.taskId) {
      const job = asRecord(await request(`https://api.sixtyfour.ai/job-status/${encodeURIComponent(state.taskId)}`, { 'x-api-key': key }));
      if (['pending', 'queued', 'running', 'processing'].includes(asText(job.status))) {
        throw new EnrichmentError('enrichment_pending', true);
      }
      if (job.status !== 'completed') throw new EnrichmentError('enrichment_search_failed');
      output = job.result;
    } else {
      const step = await runSingleStep(state, save, () =>
        request(`https://api.sixtyfour.ai/reverse-${contact.type}-async`, { 'x-api-key': key }, { lead: { [contact.type]: contact.value } }, true));
      if ('outcome' in step) return step.outcome;
      const task = asRecord(step.output);
      if (!asText(task.task_id)) throw new EnrichmentError('enrichment_invalid_response');
      state.taskId = asText(task.task_id);
      await save();
      throw new EnrichmentError('enrichment_pending', true);
    }
    const result = summarizeSixtyfour({ contact, output });
    state.result = result;
    await save();
    return result;
  },
  summarize: summarizeSixtyfour,
  extractFirstMatch({ contact, raw, observeProfile, observeProfiles }) {
    let payload = /** @type {unknown} */ (raw);
    if (!supportsRankedSearch('sixtyfour', contact.type)) {
      if (!['pending', 'queued', 'running', 'processing', 'completed'].includes(asText(raw.status))) return null;
      payload = raw.result;
    }
    const result = summarizeSixtyfour({ contact, output: payload, observeProfile, observeProfiles });
    return result.status === 'matched' ? { person: result.person } : null;
  },
  extractFields(_profile, ctx, { take, joinedLocation, emailValues, distinctValues }) {
    if (ctx.contact && supportsRankedSearch('sixtyfour', ctx.contact.type)) {
      return {
        Name: take('fullName'),
        Location: joinedLocation(take('locationName'), take('locationCountry')),
        'Current role': take('currentPosition'),
        Company: take('currentCompany'),
        Bio: take('summary'),
        'Work history': take('workHistory') ?? take('experience') ?? take('experiences'),
        Education: take('education'),
        'LinkedIn profile': take('linkedinUrl'),
        'Profile photo': take('logoUrl'),
        Email: emailValues(take('emails'), 'email', take('email')),
        'Phone number': distinctValues(take('phones'), take('phoneNumbers'), take('phone')),
        'Social handles': take('socialProfiles') ?? take('socials'),
        Certifications: take('certifications'),
        Languages: take('languages'),
      };
    }
    // Reverse lookups echo the submitted contact. Only reverse_email is an enrichment result.
    take('email');
    take('phone');
    take('reverse_phone_searched');
    return {
      Name: take('reverse_fullname'),
      'First name': take('reverse_firstname'),
      'Last name': take('reverse_lastname'),
      Location: take('reverse_location'),
      'Current role': take('reverse_title'),
      Company: take('reverse_company_name'),
      Bio: take('reverse_summary'),
      'LinkedIn profile': take('reverse_linkedin_url'),
      Email: take('reverse_email'),
    };
  },
  extractAdditionalFields(raw, { content }) {
    return { 'Personal life': content(raw.languages) };
  },
});
