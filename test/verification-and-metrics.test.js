import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DECISION_MODEL,
  DEFAULT_PROVIDERS,
  PROFILE_FIELDS,
  inputRates,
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
