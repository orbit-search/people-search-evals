import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDeciderRequest,
  defineProvider,
  Enrichment,
  evaluateDeterministicSignals,
  firstProviderMatch,
  getProvider,
  lookupCharge,
  lookupCost,
  matchFields,
  PROVIDER_IDS,
  PROVIDER_LIST,
  providerKeysFromEnv,
  providerResponses,
  providerResult,
  providerSearchMethods,
  rankOrbitCandidates,
  verifyProviderMatch,
  visibleProviderIds,
} from '../src/index.js';

test('provider registry enforces standardized contracts across every registered provider', () => {
  assert.ok(PROVIDER_IDS.includes('contextdev'));
  assert.ok(PROVIDER_IDS.includes('firecrawl'));
  const seen = new Set();
  for (const def of PROVIDER_LIST) {
    assert.ok(!seen.has(def.id), `duplicate id ${def.id}`);
    seen.add(def.id);
    assert.match(def.id, /^[a-z0-9]+$/);
    assert.ok(def.name.length > 0);
    assert.ok(def.supportedInputs.length > 0);
    assert.ok(def.directory.url.startsWith('https://'));
    assert.ok(def.pricing.kind === 'credits' || def.pricing.kind === 'flat');
    const methods = providerSearchMethods(def.id);
    assert.deepEqual(
      methods.filter((m) => m.supported).map((m) => m.id).sort(),
      [...def.supportedInputs].sort(),
    );
  }
  assert.throws(() => defineProvider({ id: 'bad-id', name: 'Bad', routing: 'direct', supportedInputs: ['name'], directory: { description: 'x', action: 'x', url: 'https://x.test' }, pricing: { kind: 'flat', cost: 0.01, label: 'x', url: 'https://x.test' } }));
  assert.throws(() => defineProvider({ id: 'missinglookup', name: 'Bad', routing: 'direct', envKey: 'X', supportedInputs: ['name'], directory: { description: 'x', action: 'x', url: 'https://x.test' }, pricing: { kind: 'flat', cost: 0.01, label: 'x', url: 'https://x.test' } }));
});

test('providerKeysFromEnv and visibleProviderIds derive visibility from registry metadata', () => {
  const emptyKeys = providerKeysFromEnv({});
  const hidden = visibleProviderIds(emptyKeys);
  assert.ok(!hidden.includes('perplexity'));
  assert.ok(!hidden.includes('contextdev'));
  assert.ok(!hidden.includes('firecrawl'));
  assert.ok(hidden.includes('orbit'));
  assert.ok(hidden.includes('exa'));

  const withContextAndFirecrawl = providerKeysFromEnv({
    CONTEXT_DEV_API_KEY: 'ctx-test-key',
    FIRECRAWL_API_KEY: 'fc-test-key',
  });
  assert.equal(withContextAndFirecrawl.contextdev, 'ctx-test-key');
  assert.equal(withContextAndFirecrawl.firecrawl, 'fc-test-key');
  const shown = visibleProviderIds(withContextAndFirecrawl);
  assert.ok(shown.includes('contextdev'));
  assert.ok(shown.includes('firecrawl'));
  assert.ok(!shown.includes('perplexity'));
});

test('Context.dev routes enrich and search endpoints, handles webmail 422, receipts, and profile fields', async () => {
  const requests = [];
  const enrichPayload = {
    match: {
      status: 'candidate',
      score: 100,
      person: {
        name: { full: 'Will Bryk', first: 'Will', last: 'Bryk' },
        email: 'will@exa.ai',
        avatar_url: 'https://example.test/will.jpg',
        bio: 'Co-Founder and CEO at Exa',
        location: { display: 'San Francisco', city: 'San Francisco', region: 'California', country: 'United States', country_code: 'USA' },
        social_urls: ['https://www.linkedin.com/in/william-bryk', 'https://x.com/willbryk'],
        website_urls: ['https://exa.ai'],
        current_role: { title: 'Co-Founder and CEO', organization: { name: 'Exa', domain: 'exa.ai' }, is_current: true },
        experience: [{ title: 'Co-Founder and CEO', organization: { name: 'Exa', domain: 'exa.ai' } }],
        education: [{ institution: { name: 'Harvard University' }, degree: 'BA' }],
        skills: ['python'],
      },
    },
    key_metadata: { credits_consumed: 20, credits_remaining: 980 },
  };
  const searchPayload = {
    results: [
      {
        name: 'Will Bryk',
        description: 'CEO & Co-Founder @ Exa',
        profiles: ['https://www.linkedin.com/in/william-bryk'],
        location: { country_code: 'US', region: 'California', city: 'San Francisco' },
        role: { title: 'Co-Founder and CEO', company: { name: 'Exa', domain: 'exa.ai' } },
        schools: ['Harvard University'],
        skills: ['python'],
      },
    ],
    key_metadata: { credits_consumed: 10, credits_remaining: 970 },
  };

  const client = new Enrichment({ contextdev: 'ctx-key' }, undefined, async (url, options) => {
    const body = JSON.parse(String(options.body));
    requests.push({ url, auth: options.headers.Authorization, body });
    if (url.endsWith('/people/enrich') && body.email === 'user@gmail.com') {
      return Response.json(
        { message: 'Freemail email addresses are not allowed', error_code: 'FREE_EMAIL_DETECTED', key_metadata: { credits_consumed: 0 } },
        { status: 422 },
      );
    }
    if (url.endsWith('/people/enrich')) return Response.json(enrichPayload);
    return Response.json(searchPayload);
  });

  // Unsupported input makes zero upstream requests.
  assert.deepEqual(await client.lookup('contextdev', { type: 'phone', value: '+14155550100' }, {}, async () => {}), { status: 'unsupported' });
  assert.equal(requests.length, 0);

  // Email enrich match.
  const emailRes = await client.lookup('contextdev', { type: 'email', value: 'will@exa.ai' }, {}, async () => {});
  assert.equal(emailRes.status, 'matched');
  assert.equal(emailRes.person.name, 'Will Bryk');
  assert.equal(requests.at(-1).url, 'https://api.context.dev/v1/people/enrich');
  assert.equal(requests.at(-1).auth, 'Bearer ctx-key');
  assert.deepEqual(requests.at(-1).body, { email: 'will@exa.ai' });

  // Freemail 422 maps to webmail_unsupported -> providerResult treats as no_match at $0.
  const freeRes = await client.lookup('contextdev', { type: 'email', value: 'user@gmail.com' }, {}, async () => {});
  assert.deepEqual(freeRes, { status: 'webmail_unsupported' });
  const freeResult = providerResult({ provider: 'contextdev', state: 'done', result: freeRes, charge: { unit: 'credits', amount: 0 } }, 1000, {});
  assert.equal(freeResult.status, 'no_match');
  assert.equal(freeResult.cost, 0);

  // LinkedIn enrich + deterministic verification via social_urls.
  const liRes = await client.lookup('contextdev', { type: 'linkedin', value: 'https://www.linkedin.com/in/william-bryk' }, {}, async () => {});
  assert.equal(liRes.status, 'matched');
  assert.deepEqual(requests.at(-1).body, { social_urls: ['https://www.linkedin.com/in/william-bryk'] });
  const liVerdict = await verifyProviderMatch({
    provider: 'contextdev',
    contact: { type: 'linkedin', value: 'https://www.linkedin.com/in/william-bryk' },
    found: { person: liRes.person, profile: enrichPayload.match.person },
  });
  assert.equal(liVerdict.confirmed, true);
  assert.equal(liVerdict.method, 'exact');

  // Name + company uses enrich with split first/last name.
  const ncRes = await client.lookup('contextdev', { type: 'name', value: 'Will Bryk', company: 'Exa' }, {}, async () => {});
  assert.equal(ncRes.status, 'matched');
  assert.equal(requests.at(-1).url, 'https://api.context.dev/v1/people/enrich');
  assert.deepEqual(requests.at(-1).body, { name: { first: 'Will', last: 'Bryk' }, company: { name: 'Exa' } });

  // Bare name uses /people/search.
  const bareRes = await client.lookup('contextdev', { type: 'name', value: 'Will Bryk' }, {}, async () => {});
  assert.equal(bareRes.status, 'matched');
  assert.equal(requests.at(-1).url, 'https://api.context.dev/v1/people/search');

  // Description uses /people/search and returns ambiguous with candidates for Decider.
  const descRes = await client.lookup('contextdev', { type: 'description', value: 'CEO of Exa' }, {}, async () => {});
  assert.equal(descRes.status, 'ambiguous');
  let observedCandidates = [];
  assert.equal(firstProviderMatch('contextdev', { type: 'description', value: 'CEO of Exa' }, searchPayload, 200, undefined, (c) => { observedCandidates = c; }), null);
  assert.equal(observedCandidates.length, 1);
  assert.equal(observedCandidates[0].name, 'Will Bryk');

  // Receipts and pricing.
  const enrichCharge = lookupCharge(new URL('https://api.context.dev/v1/people/enrich'), new Headers(), enrichPayload);
  assert.deepEqual(enrichCharge, { unit: 'credits', amount: 20 });
  assert.equal(lookupCost('contextdev', 'matched', enrichCharge, undefined, 'email').cost, 0.04);

  const headerCharge = lookupCharge(new URL('https://api.context.dev/v1/people/search'), new Headers({ 'x-credits-used': '10' }), {});
  assert.deepEqual(headerCharge, { unit: 'credits', amount: 10 });
  assert.equal(lookupCost('contextdev', 'matched', headerCharge, undefined, 'name').cost, 0.02);

  // Field extraction for both enrich and search shapes.
  const [enrichedView, searchView] = providerResponses([
    { provider: 'contextdev', responseProfile: enrichPayload.match.person },
    { provider: 'contextdev', responseProfile: searchPayload.results[0] },
  ]);
  assert.equal(enrichedView.fields.Name, 'Will Bryk');
  assert.equal(enrichedView.fields['Current role'], 'Co-Founder and CEO');
  assert.equal(enrichedView.fields.Company, 'Exa');
  assert.equal(enrichedView.fields['LinkedIn profile'], 'https://www.linkedin.com/in/william-bryk');
  assert.equal(enrichedView.fields['Employer domains'], 'exa.ai');
  assert.equal(enrichedView.fields.Email, 'will@exa.ai');
  assert.ok(matchFields({ provider: 'contextdev' }, enrichPayload.match.person).includes('Work history'));

  assert.equal(searchView.fields.Name, 'Will Bryk');
  assert.equal(searchView.fields.Location, 'San Francisco, California, US');
  assert.equal(searchView.fields.Company, 'Exa');
  assert.equal(searchView.fields['LinkedIn profile'], 'https://www.linkedin.com/in/william-bryk');
  assert.deepEqual(searchView.fields.Education, ['Harvard University']);
});

test('Firecrawl Alexandria submits async Agent v2 job with exchange enabled, polls, parses receipts, and extracts fields', async () => {
  const state = {};
  const calls = [];
  const completedPayload = {
    success: true,
    status: 'completed',
    creditsUsed: 42,
    exchange: { enabled: true, paidCalls: 2, creditsUsed: 12 },
    data: {
      profiles: [
        {
          full_name: 'Ada Lovelace',
          headline: 'Mathematician and Computing Pioneer',
          current_role: 'Chief Analyst',
          company: 'Analytical Engine Co',
          company_domain: 'analytical.example',
          location: 'London, United Kingdom',
          emails: ['ada@analytical.example'],
          phones: ['+442079460958'],
          linkedin_url: 'https://www.linkedin.com/in/ada-lovelace',
          social_urls: ['https://github.com/ada'],
          work_history: [{ title: 'Chief Analyst', company: 'Analytical Engine Co' }],
          education: [{ school: 'University of London' }],
          languages: ['English', 'French'],
          sources: ['https://analytical.example/team'],
        },
      ],
    },
  };

  let polls = 0;
  const client = new Enrichment({ firecrawl: 'fc-secret-key' }, undefined, async (url, options) => {
    calls.push({ url, method: options.method, auth: options.headers.Authorization, body: options.body ? JSON.parse(String(options.body)) : undefined });
    if (options.method === 'POST') return Response.json({ success: true, id: 'agent-job-1' });
    polls++;
    if (polls === 1) return Response.json({ success: true, status: 'processing' });
    return Response.json(completedPayload);
  });

  const contact = { type: 'email', value: 'ada@analytical.example' };
  await assert.rejects(client.lookup('firecrawl', contact, state, async () => {}), { code: 'enrichment_pending', retryable: true });
  assert.equal(state.taskId, 'agent-job-1');
  assert.equal(calls[0].url, 'https://api.firecrawl.dev/v2/agent');
  assert.equal(calls[0].auth, 'Bearer fc-secret-key');
  assert.equal(calls[0].body.model, 'spark-2');
  assert.deepEqual(calls[0].body.exchange, { enabled: true });
  assert.ok(calls[0].body.schema);

  // First poll still processing.
  await assert.rejects(client.lookup('firecrawl', contact, state, async () => {}), { code: 'enrichment_pending', retryable: true });
  assert.equal(calls[1].url, 'https://api.firecrawl.dev/v2/agent/agent-job-1');

  // Second poll completes.
  const final = await client.lookup('firecrawl', contact, state, async () => {});
  assert.equal(final.status, 'matched');
  assert.equal(final.person.name, 'Ada Lovelace');

  // firstProviderMatch ignores processing and captures completed.
  assert.equal(firstProviderMatch('firecrawl', contact, { success: true, status: 'processing' }, 200), null);
  let observedProfile;
  const first = firstProviderMatch('firecrawl', contact, completedPayload, 200, (_e, p) => { observedProfile = p; });
  assert.equal(first?.person.name, 'Ada Lovelace');
  assert.equal(observedProfile?.full_name, 'Ada Lovelace');

  // Billing receipt and cost calculation ($99 / 100,000 credits = $0.00099/credit).
  const charge = lookupCharge(new URL('https://api.firecrawl.dev/v2/agent/agent-job-1'), new Headers(), completedPayload);
  assert.deepEqual(charge, { unit: 'credits', amount: 42 });
  assert.ok(Math.abs(lookupCost('firecrawl', 'matched', charge, undefined, 'email').cost - 42 * (99 / 100000)) < 1e-9);

  // Fallback to exchange.creditsUsed when top-level creditsUsed is null/absent.
  const exchangeOnlyCharge = lookupCharge(
    new URL('https://api.firecrawl.dev/v2/agent/agent-job-2'),
    new Headers(),
    { status: 'completed', creditsUsed: null, exchange: { enabled: true, paidCalls: 1, creditsUsed: 20 } },
  );
  assert.deepEqual(exchangeOnlyCharge, { unit: 'credits', amount: 20 });

  // Field projection and depth.
  const [view] = providerResponses([{ provider: 'firecrawl', responseProfile: completedPayload.data.profiles[0] }]);
  assert.equal(view.fields.Name, 'Ada Lovelace');
  assert.equal(view.fields.Company, 'Analytical Engine Co');
  assert.equal(view.fields['Current role'], 'Chief Analyst');
  assert.equal(view.fields['LinkedIn profile'], 'https://www.linkedin.com/in/ada-lovelace');
  assert.equal(view.fields['Employer domains'], 'analytical.example');
  assert.deepEqual(view.fields['Personal life'], ['English', 'French']);
  assert.deepEqual(view.fields.Sources, ['https://analytical.example/team']);
  assert.equal(getProvider('firecrawl')?.hideWhenUnconfigured, true);
});

test('rankOrbitCandidates prefers substantive exact-name profiles over thin stubs on bare-name searches', () => {
  const exactNameSummary = { matches: [{ field: 'name', outcome: 'exact' }] };
  const thinHighSourceStub = {
    confidence: 0.308,
    match_summary: exactNameSummary,
    preview: { displayName: 'Daniel Kim', sourceCount: 71 },
    profile: { displayName: 'Daniel Kim', sections: { socials: { items: [] } } },
  };
  const joblessStub = {
    confidence: 0.31,
    match_summary: exactNameSummary,
    preview: { displayName: 'Daniel Kim', sourceCount: 11 },
    profile: { displayName: 'Daniel Kim', sections: { bio: { bio: 'Daniel Kim' }, socials: { items: [{ media: 'x', handle: 'dk' }] } } },
  };
  const substantiveLowerSources = {
    confidence: 0.272,
    match_summary: exactNameSummary,
    preview: { displayName: 'Daniel Kim', sourceCount: 4 },
    profile: {
      displayName: 'Daniel Kim',
      headline: { jobTitle: 'VP', companyName: 'Saba Capital Management', schoolName: 'Rutgers' },
      sections: {
        bio: { bio: 'VP at Saba Capital Management.' },
        jobs: { items: [{ title: 'VP', company: 'Saba Capital Management' }] },
        education: { items: [{ school: 'Rutgers' }] },
        socials: { items: [{ media: 'linkedin', handle: 'daniel-kim-saba' }] },
      },
    },
  };
  const substantiveHigherSources = {
    confidence: 0.29,
    match_summary: exactNameSummary,
    preview: { displayName: 'Daniel Kim', sourceCount: 18 },
    profile: {
      displayName: 'Daniel Kim',
      headline: { jobTitle: 'Founder', companyName: 'Acme Corp' },
      sections: {
        bio: { bio: 'Founder at Acme Corp.' },
        jobs: { items: [{ title: 'Founder', company: 'Acme Corp' }] },
        socials: { items: [{ media: 'linkedin', handle: 'daniel-kim-acme' }] },
      },
    },
  };

  const ranked = rankOrbitCandidates(
    [joblessStub, thinHighSourceStub, substantiveLowerSources],
    { type: 'name', value: 'Daniel Kim' },
  );
  assert.equal(ranked[0], substantiveLowerSources);

  // Among substantive candidates, more sources still wins.
  const rankedSubstantive = rankOrbitCandidates(
    [substantiveLowerSources, thinHighSourceStub, substantiveHigherSources],
    { type: 'name', value: 'Daniel Kim' },
  );
  assert.equal(rankedSubstantive[0], substantiveHigherSources);
  assert.equal(rankedSubstantive[1], substantiveLowerSources);
});

test('buildDeciderRequest compacts work and education uniformly across providers without dropping history', () => {
  const contact = { type: 'description', value: 'CTO of Stripe' };
  const hugeUrl = 'https://storage.googleapis.com/example/' + 'a'.repeat(400);
  const rawProfile = {
    displayName: 'Jane Example',
    headline: { jobTitle: 'CTO', companyName: 'Example Corp' },
    sections: {
      bio: { bio: 'Technology executive.' },
      jobs: {
        items: Array.from({ length: 8 }, (_, idx) => ({
          id: `00000000-0000-0000-0000-00000000000${idx}`,
          imageUrl: hugeUrl,
          title: idx === 0 ? 'CTO' : `Engineer ${idx}`,
          company: idx === 0 ? 'Stripe' : `Company ${idx}`,
          startDate: '2020-01',
          endDate: '2025-01',
          summary: 'x'.repeat(500),
        })),
      },
      education: {
        items: [{ id: 'edu-1', imageUrl: hugeUrl, school: 'MIT', degree: 'BS', fieldOfStudy: 'CS' }],
      },
    },
  };
  const signals = evaluateDeterministicSignals(contact, rawProfile, 'orbit');
  const body = buildDeciderRequest(contact, 'orbit', { name: 'Jane Example', profile: rawProfile }, signals);
  const parsed = JSON.parse(body);
  assert.ok(Buffer.byteLength(body) < 8000);
  assert.equal(parsed.state.profile.work.length, 8);
  assert.equal(parsed.state.profile.work[0].company, 'Stripe');
  assert.equal(parsed.state.profile.work[0].imageUrl, undefined);
  assert.equal(parsed.state.profile.work[0].id, undefined);
  assert.equal(parsed.state.profile.education[0].school, 'MIT');
  assert.equal(parsed.state.profile.education[0].imageUrl, undefined);
});
