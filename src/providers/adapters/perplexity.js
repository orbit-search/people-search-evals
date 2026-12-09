// Perplexity People Search provider definition (direct Search API with people search_type).
import { defineProvider, runSingleStep } from '../contract.js';
import { peopleSearch, peopleSearchMatch } from '../people-search.js';

/** @param {import('../contract.js').SummarizeContext} ctx */
function summarizePerplexity({ contact, output, observeProfile, observeProfiles }) {
  const match = peopleSearchMatch('perplexity', contact, output, observeProfiles);
  if (match.status !== 'matched') return { status: match.status };
  observeProfile?.(match.evidence, match.profile);
  return {
    status: 'matched',
    person: { name: match.name.slice(0, 150), bio: match.summary.slice(0, 300) || 'No short bio available.' },
  };
}

export default defineProvider({
  id: 'perplexity',
  name: 'Perplexity',
  routing: 'direct',
  envKey: 'PERPLEXITY_API_KEY',
  logoExt: 'svg',
  hideWhenUnconfigured: true,
  columnPriority: 2,
  supportedInputs: ['name', 'description'],
  directory: {
    description: 'Find professional profiles through the Search API.',
    action: 'Read API docs',
    url: 'https://docs.perplexity.ai/docs/search/filters/people-search',
  },
  pricing: {
    kind: 'flat',
    cost: 0.005,
    label: 'Perplexity Search API rate',
    url: 'https://docs.perplexity.ai/docs/getting-started/pricing',
  },
  async lookup({ contact, key, state, save, request }) {
    const step = await runSingleStep(state, save, () => peopleSearch('perplexity', contact, key, request));
    if ('outcome' in step) return step.outcome;
    const result = summarizePerplexity({ contact, output: step.output });
    state.result = result;
    await save();
    return result;
  },
  summarize: summarizePerplexity,
  extractFields(profile, _ctx, { take }) {
    const title = typeof profile.title === 'string' ? profile.title : '';
    const parts = title.split('|').map((part) => part.trim()).filter((part) => part && !/^linkedin$/i.test(part));
    const headline = parts.length > 1 ? parts[1].replace(/\s*[-–]\s*LinkedIn$/i, '').trim() : '';
    const location = parts.length > 2 ? parts[2].replace(/\s*[-–]\s*LinkedIn$/i, '').trim() : undefined;
    const roleAtCompany = /^(.+?)\s+at\s+(.+)$/i.exec(headline);
    if (headline || location) take('title');
    const snippet = take('snippet');
    return {
      Name: take('name'),
      Location: location || undefined,
      'Current role': roleAtCompany ? roleAtCompany[1].trim() : headline || undefined,
      Company: roleAtCompany ? roleAtCompany[2].trim() : undefined,
      Bio: snippet,
      'LinkedIn profile': take('url'),
    };
  },
});
