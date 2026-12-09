// Exa People Search provider definition (direct Search API with people category).
import { asRecord, defineProvider, isValidChargeAmount, runSingleStep } from '../contract.js';
import { peopleSearch, peopleSearchMatch } from '../people-search.js';

/** @param {import('../contract.js').SummarizeContext} ctx */
function summarizeExa({ contact, output, observeProfile, observeProfiles }) {
  const match = peopleSearchMatch('exa', contact, output, observeProfiles);
  if (match.status !== 'matched') return { status: match.status };
  observeProfile?.(match.evidence, match.profile);
  return {
    status: 'matched',
    person: { name: match.name.slice(0, 150), bio: match.summary.slice(0, 300) || 'No short bio available.' },
  };
}

export default defineProvider({
  id: 'exa',
  name: 'Exa',
  routing: 'direct',
  envKey: 'EXA_API_KEY',
  logoExt: 'png',
  columnPriority: 1,
  supportedInputs: ['name', 'description'],
  directory: {
    description: 'Search professional profiles by name, company, or description.',
    action: 'Read API docs',
    url: 'https://exa.ai/docs/reference/search',
  },
  pricing: {
    kind: 'flat',
    cost: 0.007,
    label: 'Exa Auto search rate',
    billedLabel: 'Reported by Exa',
    url: 'https://exa.ai/pricing',
    acceptUsdReceipt: true,
  },
  parseCharge(url, _headers, body) {
    if (url.hostname !== 'api.exa.ai' || url.pathname !== '/search' || !Array.isArray(body.results)) return null;
    const total = asRecord(body.costDollars).total;
    return isValidChargeAmount(total) ? { unit: 'usd', amount: total } : null;
  },
  async lookup({ contact, key, state, save, request }) {
    const step = await runSingleStep(state, save, () => peopleSearch('exa', contact, key, request));
    if ('outcome' in step) return step.outcome;
    const result = summarizeExa({ contact, output: step.output });
    state.result = result;
    await save();
    return result;
  },
  summarize: summarizeExa,
  extractFields(profile, _ctx, { take, linkedInUrl }) {
    const source = profile.sourceUrl;
    const linkedin = linkedInUrl(source);
    if (linkedin) take('sourceUrl');
    return {
      Name: take('name'),
      'First name': take('firstName'),
      'Last name': take('lastName'),
      Location: take('location'),
      'Current role': take('role'),
      Company: take('company'),
      'Work history': take('workHistory'),
      Education: take('educationHistory'),
      'Public work': take('research', 'notableWorks'),
      'LinkedIn profile': linkedin,
    };
  },
});
