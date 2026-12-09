import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DECISION_MODEL,
  DEFAULT_PROVIDERS,
  PROFILE_FIELDS,
  captureProfile,
  displayedSearchSeconds,
  firstProviderMatch,
  inputRates,
  isSubstantiveText,
  matchFields,
  providerAverages,
  providerSearchMethods,
  SEARCH_METHODS,
  supportsPersonLookup,
  verifyProviderMatch,
} from '../src/index.js';

test('bare name lookups confirm exact name matches and reject non-exact names without calling decider', async () => {
  let called = 0;
  const fetcher = async () => { called++; throw Error('should not call decider'); };

  const exact = await verifyProviderMatch({
    provider: 'exa',
    contact: { type: 'name', value: 'Jane Doe' },
    found: null,
    candidates: [{ name: 'Jane  Doe', profile: { name: 'Jane  Doe', title: 'Engineer' } }],
    openrouterKey: 'sk-or-test',
    fetcher,
  });
  assert.equal(exact.confirmed, true);
  assert.equal(exact.method, 'exact');

  const mismatch = await verifyProviderMatch({
    provider: 'exa',
    contact: { type: 'name', value: 'Jane Doe' },
    found: { person: { name: 'Janet Doe', bio: 'Engineer' }, profile: { name: 'Janet Doe', title: 'Engineer' } },
    openrouterKey: 'sk-or-test',
    fetcher,
  });
  assert.equal(mismatch.confirmed, false);
  assert.equal(mismatch.method, 'conflict');
  assert.equal(called, 0);
});

test('unique-signal lookups confirm deterministic/non-conflicting matches and reject conflicts without calling decider', async () => {
  let called = 0;
  const fetcher = async () => { called++; throw Error('should not call decider'); };

  const exactEmail = await verifyProviderMatch({
    provider: 'pdl',
    contact: { type: 'email', value: 'jane@acme.com' },
    found: { person: { name: 'Jane Doe', bio: 'CTO' }, profile: { full_name: 'Jane Doe', work_email: 'jane@acme.com' } },
    openrouterKey: 'sk-or-test',
    fetcher,
  });
  assert.equal(exactEmail.confirmed, true);
  assert.equal(exactEmail.method, 'exact');

  const nonEchoedPhone = await verifyProviderMatch({
    provider: 'contactout',
    contact: { type: 'phone', value: '+14155551234' },
    found: { person: { name: 'Jane Doe', bio: 'CTO' }, profile: { full_name: 'Jane Doe', company: 'Acme' } },
    openrouterKey: 'sk-or-test',
    fetcher,
  });
  assert.equal(nonEchoedPhone.confirmed, true);
  assert.equal(nonEchoedPhone.method, 'exact');

  const linkedInConflict = await verifyProviderMatch({
    provider: 'pearch',
    contact: { type: 'linkedin', value: 'https://www.linkedin.com/in/jane-doe' },
    found: { person: { name: 'John Smith', bio: 'Sales' }, profile: { first_name: 'John', last_name: 'Smith', linkedin_url: 'https://www.linkedin.com/in/john-smith-other' } },
    openrouterKey: 'sk-or-test',
    fetcher,
  });
  assert.equal(linkedInConflict.confirmed, false);
  assert.equal(linkedInConflict.method, 'conflict');
  assert.equal(called, 0);
});

test('descriptions and company-qualified lookups use perplexity/pplx-decider-v1.2', async () => {
  const seenModels = [];
  const fetcher = async (_url, options) => {
    const body = JSON.parse(options.body);
    seenModels.push(body.model);
    const score = body.state.profile.name === 'Right Person' ? 0.93 : 0.14;
    return new Response(JSON.stringify({
      model: DECISION_MODEL,
      answers: { same_person: { type: 'noul', noul: score } },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const confirmed = await verifyProviderMatch({
    provider: 'perplexity',
    contact: { type: 'description', value: 'CTO at Acme Corp in Austin' },
    found: null,
    candidates: [
      { name: 'Wrong Person', profile: { name: 'Wrong Person', title: 'Wrong Person | Designer at OtherCo', url: 'https://www.linkedin.com/in/wrong' } },
      { name: 'Right Person', profile: { name: 'Right Person', title: 'Right Person | CTO at Acme Corp', url: 'https://www.linkedin.com/in/right' } },
    ],
    openrouterKey: 'sk-or-test',
    fetcher,
  });
  assert.equal(confirmed.confirmed, true);
  assert.equal(confirmed.candidate.name, 'Right Person');
  assert.equal(confirmed.confidenceLevel, 'high');
  assert.deepEqual(seenModels, [DECISION_MODEL, DECISION_MODEL]);

  const rejectedJob = await verifyProviderMatch({
    provider: 'perplexity',
    contact: { type: 'name', value: 'Sam Altman', company: 'OpenAI' },
    found: { person: { name: 'Sam Altman', bio: 'Realtor' }, profile: { name: 'Sam Altman', title: 'Sam Altman | Realtor at Local Homes', url: 'https://www.linkedin.com/in/sam-realtor' } },
    openrouterKey: 'sk-or-test',
    fetcher,
  });
  assert.equal(rejectedJob.confirmed, false);
  assert.equal(rejectedJob.confidenceLevel, 'low');
});

test('providerAverages counts unsupported inputs as misses and inputRates isolates supported inputs', () => {
  const comparisons = [
    { input_type: 'name', results: JSON.stringify([
      { id: 'orbit', status: 'matched', failure: null, seconds: 2, fields: ['Name', 'Company'], cost: 0.005 },
      { id: 'perplexity', status: 'matched', failure: null, seconds: 0.5, fields: ['Name'], cost: 0.005 },
    ]) },
    { input_type: 'phone', results: JSON.stringify([
      { id: 'orbit', status: 'matched', failure: null, seconds: 3, fields: ['Name', 'Phone number'], cost: 0.005 },
    ]) },
  ];

  const overall = providerAverages(comparisons, ['orbit', 'perplexity']);
  const byId = new Map(overall.map((r) => [r.provider, r]));
  assert.equal(byId.get('orbit').foundRate, 1);
  assert.equal(byId.get('perplexity').foundRate, 0.5);

  const phoneRates = inputRates(comparisons, ['orbit', 'perplexity']).find((g) => g.id === 'phone').rates;
  assert.deepEqual(phoneRates.map((r) => [r.provider, r.matches, r.attempts]), [['orbit', 1, 1]]);
});

test('newly added providers are not penalized for historical searches and mark insufficient data', () => {
  const historical = [
    { created_at: 1000, results: JSON.stringify([{ id: 'orbit', status: 'matched', failure: null, seconds: 1, fields: ['Name'], cost: 0.005 }]) },
    { created_at: 2000, results: JSON.stringify([{ id: 'orbit', status: 'matched', failure: null, seconds: 1, fields: ['Name'], cost: 0.005 }]) },
    { created_at: 3000, results: JSON.stringify([
      { id: 'orbit', status: 'matched', failure: null, seconds: 1, fields: ['Name'], cost: 0.005 },
      { id: 'contextdev', status: 'matched', failure: null, seconds: 0.4, fields: ['Name', 'Company'], cost: 0.02 },
    ]) },
    // After contextdev launched (created_at 4000 >= 3000), a phone search where contextdev is absent counts as a miss.
    { created_at: 4000, results: JSON.stringify([
      { id: 'orbit', status: 'matched', failure: null, seconds: 1, fields: ['Name'], cost: 0.005 },
    ]) },
  ];

  // Brand-new provider (firecrawl) has zero comparisons -> attempts: 0, foundRate: null (never 0%).
  // contextdev launched at t=3000 -> only counts t=3000 (match) and t=4000 (unsupported miss), NOT t=1000/2000.
  const raw = providerAverages(historical, ['orbit', 'contextdev', 'firecrawl']);
  const byId = new Map(raw.map((r) => [r.provider, r]));
  assert.equal(byId.get('orbit').attempts, 4);
  assert.equal(byId.get('contextdev').attempts, 2);
  assert.equal(byId.get('contextdev').foundRate, 0.5);
  assert.equal(byId.get('firecrawl').attempts, 0);
  assert.equal(byId.get('firecrawl').foundRate, null);
  assert.equal(byId.get('firecrawl').insufficientData, true);

  // With minAttempts: 5, providers under threshold show insufficientData and null headline metrics.
  const thresholded = providerAverages(historical, ['orbit', 'contextdev', 'firecrawl'], { minAttempts: 5 });
  for (const row of thresholded) {
    assert.equal(row.insufficientData, true);
    assert.equal(row.foundRate, null);
    assert.equal(row.seconds, null);
    assert.equal(row.cost, null);
    assert.equal(row.fields, null);
  }
});

test('providerSearchMethods matches supportsPersonLookup and exports all 35 profile fields', () => {
  assert.equal(PROFILE_FIELDS.length, 35);
  for (const provider of DEFAULT_PROVIDERS) {
    const methods = providerSearchMethods(provider);
    assert.equal(methods.length, SEARCH_METHODS.length);
    for (const { id, supported } of methods) {
      assert.equal(supported, provider === 'orbit' || supportsPersonLookup(provider, id));
    }
  }
});

test('depth fixes: no Sources/Web presence double-count, competitor languages -> Personal life, Perplexity & Sixtyfour extraction, refusal filtering', () => {
  // Orbit: Sources alone must NOT synthesize Web presence.
  const orbitFields = matchFields({ provider: 'orbit' }, {
    displayName: 'Ada Lovelace',
    sources: [{ link: 'https://example.test', title: 'Bio' }],
  });
  assert.ok(orbitFields.includes('Sources'));
  assert.ok(!orbitFields.includes('Web presence'));

  // Competitor languages count under Personal life.
  const pdlFields = matchFields({ provider: 'pdl' }, { full_name: 'Ada Lovelace', languages: ['English', 'French'] });
  assert.ok(pdlFields.includes('Personal life'));

  // Perplexity extracts Current role, Company, and Bio from title + snippet.
  const pplxFields = matchFields({ provider: 'perplexity' }, {
    name: 'Jane Good',
    title: 'Jane Good | VP Engineering at Stripe',
    url: 'https://www.linkedin.com/in/jane-good',
    snippet: 'VP Engineering leading platform reliability at Stripe.',
  });
  assert.ok(pplxFields.includes('Current role'));
  assert.ok(pplxFields.includes('Company'));
  assert.ok(pplxFields.includes('Bio'));
  assert.ok(pplxFields.includes('LinkedIn profile'));

  // Sixtyfour extracts full fields while rejecting refusal/placeholder text.
  assert.equal(isSubstantiveText("I couldn't find an email for this person."), false);
  assert.equal(isSubstantiveText('Not available'), false);
  assert.equal(isSubstantiveText('jane@acme.com'), true);
  const sixtyfourFields = matchFields({ provider: 'sixtyfour', contact: { type: 'linkedin' } }, {
    fullName: 'Jane Doe',
    currentPosition: 'CTO',
    currentCompany: 'Acme',
    email: "I couldn't find an email address for Jane Doe.",
    phone: 'Not publicly listed',
    workHistory: [{ company: 'Acme', title: 'CTO' }],
    socialProfiles: ['https://github.com/janedoe'],
    languages: ['English'],
  });
  assert.ok(sixtyfourFields.includes('Work history'));
  assert.ok(sixtyfourFields.includes('Social handles'));
  assert.ok(sixtyfourFields.includes('Personal life'));
  assert.ok(!sixtyfourFields.includes('Email'));
  assert.ok(!sixtyfourFields.includes('Phone number'));
});

test('Orbit latency waits for first profile sections, displayedSearchSeconds & captureProfile are provider-uniform, and Orbit verifies uniformly', async () => {
  const contact = { type: 'email', value: 'ada@example.test' };
  // Enriching with bare displayName (no sections) must NOT trigger firstProviderMatch yet.
  const noSections = firstProviderMatch('orbit', contact, {
    status: 'running',
    provider_results_final: true,
    results: [{ profile_id: 'ada', status: 'enriching', sources: ['candidate_discovery'], preview: { displayName: 'Ada Lovelace' }, profile: { displayName: 'Ada Lovelace' }, match_summary: { matches: [{ field: 'email', outcome: 'exact' }] } }],
  }, 200);
  assert.equal(noSections, null);

  // Once first profile sections arrive, firstProviderMatch fires.
  const withSections = firstProviderMatch('orbit', contact, {
    status: 'running',
    results: [{ profile_id: 'ada', status: 'enriching', profile: { displayName: 'Ada Lovelace', sections: { bio: { bio: 'Mathematician' } } } }],
  }, 200);
  assert.equal(withSections?.person.name, 'Ada Lovelace');

  // displayedSearchSeconds treats Orbit identically to other providers.
  assert.equal(displayedSearchSeconds({ id: 'orbit', status: 'no_match', failure: null, seconds: null, durationSeconds: 4.2 }), 4.2);

  // captureProfile keeps large profiles uniformly for all providers without Orbit-only compaction.
  const big = { text: 'x'.repeat(600 * 1024), api_key: 'secret' };
  const captured = captureProfile(big);
  assert.equal(captured?.text.length, 600 * 1024);
  assert.equal(captured?.api_key, undefined);

  // verifyProviderMatch verifies Orbit profiles using Orbit's nested identifiers.
  const orbitVerified = await verifyProviderMatch({
    provider: 'orbit',
    contact: { type: 'email', value: 'ada@example.test' },
    found: { person: { name: 'Ada Lovelace', bio: 'Mathematician' }, profile: { displayName: 'Ada Lovelace', emails: ['ada@example.test'] } },
    openrouterKey: 'sk-or-test',
    fetcher: async () => { throw Error('exact match must not call decider'); },
  });
  assert.equal(orbitVerified.confirmed, true);
  assert.equal(orbitVerified.method, 'exact');
});

test('named-email lookups confirm exact email or name directly and use perplexity/pplx-decider-v1.2 when name differs', async () => {
  let deciderCalls = 0;
  const fetcher = async (_url, options) => {
    deciderCalls++;
    const body = JSON.parse(options.body);
    assert.equal(body.model, DECISION_MODEL);
    assert.equal(body.state.name_hint, 'Ada Lovelace');
    assert.equal(body.state.search_query, 'Ada Lovelace <ada@example.test>');
    const score = body.state.profile.name === 'Augusta Ada King' ? 0.91 : 0.08;
    return new Response(JSON.stringify({
      model: DECISION_MODEL,
      answers: { same_person: { type: 'noul', noul: score } },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  // Matching name without echoed email confirms immediately without decider.
  const exactName = await verifyProviderMatch({
    provider: 'pearch',
    contact: { type: 'email', value: 'ada@example.test', name: 'Ada Lovelace' },
    found: { person: { name: 'Ada Lovelace', bio: 'Mathematician' }, profile: { first_name: 'Ada', last_name: 'Lovelace' } },
    openrouterKey: 'sk-or-test',
    fetcher,
  });
  assert.equal(exactName.confirmed, true);
  assert.equal(exactName.method, 'exact');
  assert.equal(deciderCalls, 0);

  // Different name without echoed email invokes decider and accepts alias/nickname with high score.
  const aliasMatch = await verifyProviderMatch({
    provider: 'pearch',
    contact: { type: 'email', value: 'ada@example.test', name: 'Ada Lovelace' },
    found: { person: { name: 'Augusta Ada King', bio: 'Mathematician' }, profile: { first_name: 'Augusta Ada', last_name: 'King' } },
    openrouterKey: 'sk-or-test',
    fetcher,
  });
  assert.equal(aliasMatch.confirmed, true);
  assert.equal(aliasMatch.method, 'decider');
  assert.equal(aliasMatch.confidenceLevel, 'high');
  assert.equal(deciderCalls, 1);

  // Unrelated person without echoed email is rejected by decider.
  const wrongPerson = await verifyProviderMatch({
    provider: 'pearch',
    contact: { type: 'email', value: 'ada@example.test', name: 'Ada Lovelace' },
    found: { person: { name: 'John Smith', bio: 'Sales' }, profile: { first_name: 'John', last_name: 'Smith' } },
    openrouterKey: 'sk-or-test',
    fetcher,
  });
  assert.equal(wrongPerson.confirmed, false);
  assert.equal(wrongPerson.method, 'decider');
  assert.equal(wrongPerson.confidenceLevel, 'low');
  assert.equal(deciderCalls, 2);
});
