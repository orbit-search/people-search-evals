import assert from 'node:assert/strict';
import test from 'node:test';
import { Enrichment } from '../src/providers/enrichment.js';
import { firstProviderMatch } from '../src/providers/first-match.js';
import { Monid } from '../src/providers/monid.js';
import { monidLookup } from '../src/providers/monid-inputs.js';

const name = { type: 'name', value: 'Ada Lovelace' };
const linkedIn = { type: 'linkedin', value: 'https://www.linkedin.com/in/ada' };

test('Monid requests send each vendor’s accepted input', () => {
  assert.deepEqual(monidLookup('apollo', name).input.queryParams, { name: name.value });
  assert.deepEqual(monidLookup('apollo', { ...name, company: 'Computing' }),
    { endpoint: '/people/match', input: { queryParams: { name: name.value, organization_name: 'Computing' } } });
  assert.deepEqual(monidLookup('pdl', name), {
    endpoint: '/v5/person/search', input: { body: { query: { term: { full_name: 'ada lovelace' } }, size: 3 } },
  });
  assert.deepEqual(monidLookup('contactout', name).input.body, { name: name.value, page_size: 3 });
  assert.deepEqual(monidLookup('contactout', { ...name, company: 'Computing' }).input.body,
    { full_name: 'Ada Lovelace', company: ['Computing'] });
  assert.deepEqual(monidLookup('datalegion', { ...name, company: 'Computing' }).input.body,
    { full_name: 'Ada Lovelace', company: 'Computing', min_confidence: 'high' });
  assert.deepEqual(monidLookup('hunterio', linkedIn).input.queryParams, { linkedin_handle: 'ada' });
  assert.deepEqual(monidLookup('datalegion', linkedIn).input.body, { social_url: linkedIn.value, min_confidence: 'high' });
});

test('PDL exact-name search defaults to the first match when multiple profiles are returned', async () => {
  for (const [total, status] of [[0, 'no_match'], [1, 'matched'], [2, 'matched']]) {
    const output = { status: 200, total, data: total ? [{ full_name: 'ada lovelace', job_title: 'Engineer' }] : [] };
    const result = { runId: 'example', status: 'COMPLETED', providerResponse: { httpStatus: 200 }, output };
    const service = new Monid('test-key', async () => Response.json(result));
    assert.equal((await service.lookupProvider('pdl', name, {}, async () => {})).status, status);
    assert.equal(Boolean(firstProviderMatch('pdl', name, result, 200)), status === 'matched');
  }
});

test('Sixtyfour searches names and reads the retained job once', async () => {
  const state = {};
  const requests = [];
  const items = { items: [{ status: 'succeeded', result: { fullName: 'Ada Lovelace', summary: 'Engineer.' } }], next_cursor: null };
  const service = new Enrichment({ sixtyfour: 'test-key' }, undefined, async (url, options) => {
    requests.push({ url, ...options });
    if (options.method === 'POST') return Response.json({ job_id: 'job/1', status: 'queued' }, { status: 202 });
    if (url.endsWith('/items')) return Response.json(items);
    return Response.json({ job_id: 'job/1', status: 'succeeded', charge_credits: 0.1 });
  });
  await assert.rejects(service.lookup('sixtyfour', name, state, async () => {}), { code: 'enrichment_pending' });
  assert.equal(state.taskId, 'job/1');
  assert.deepEqual(await service.lookup('sixtyfour', name, state, async () => {}), {
    status: 'matched', person: { name: 'Ada Lovelace', bio: 'Engineer.' },
  });
  assert.equal(requests[0].url, 'https://api.sixtyfour.ai/v1/people/search');
  assert.deepEqual(JSON.parse(requests[0].body).filters.query.bool.filter, [{ match_phrase: { fullName: name.value } }]);
  assert.deepEqual(requests.slice(1).map(({ url, method }) => [url, method]), [
    ['https://api.sixtyfour.ai/v1/jobs/job%2F1', 'GET'], ['https://api.sixtyfour.ai/v1/jobs/job%2F1/items', 'GET'],
  ]);
  let observed;
  assert.ok(firstProviderMatch('sixtyfour', name, items, 200, (profile) => { observed = profile; }));
  assert.equal(observed.searchProfile.summary, 'Engineer.');
});

test('Pearch description search polls the saved task instead of starting again', async () => {
  const contact = { type: 'description', value: 'An early computer programmer' };
  const state = {};
  const requests = [];
  const snapshot = { status: 'completed', result: { status: 'Done', search_results: [
    { profile: { first_name: 'Ada', last_name: 'Lovelace', title: 'Engineer' }, score: 4 },
  ] } };
  const service = new Enrichment({ pearch: 'test-key' }, undefined, async (url, options) => {
    requests.push({ url, ...options });
    return options.method === 'POST' ? Response.json({ task_id: 'task/1' }, { status: 202 }) : Response.json(snapshot);
  });
  await assert.rejects(service.lookup('pearch', contact, state, async () => {}), { code: 'enrichment_pending' });
  assert.equal((await service.lookup('pearch', contact, state, async () => {})).status, 'matched');
  assert.deepEqual(JSON.parse(requests[0].body), { query: contact.value, limit: 3, type: 'pro', insights: true, reveal_emails: true, reveal_phones: true, async: true });
  assert.equal(requests[1].url, 'https://api.pearch.ai/v2/search/status/task%2F1');
  assert.ok(firstProviderMatch('pearch', contact, snapshot, 200));
});

test('description searches capture ranked candidates from each new Monid route', async () => {
  const contact = { type: 'description', value: 'Robotics engineers' };
  const cases = [
    ['apollo', '/mixed_people/api_search', { people: [{ first_name: 'Ada', last_name_obfuscated: 'L***' }] }],
    ['pdl', '/v5/person/search', { status: 200, data: [{ full_name: 'Ada Example' }] }],
    ['datalegion', '/person/discover/base/no-pii', { matches: [{ person: { full_name: 'Ada Example' } }] }],
    ['contactout', '/v1/people/search/work-email', { status_code: 200, profiles: { example: { full_name: 'Ada Example' } } }],
  ];
  for (const [provider, endpoint, output] of cases) {
    const snapshot = { runId: 'fixture', status: 'COMPLETED', providerResponse: { httpStatus: 200 }, output };
    const monid = new Monid('test-key', async (_url, options) => {
      const request = JSON.parse(options.body);
      assert.equal(request.endpoint, endpoint);
      assert.ok(JSON.stringify(request.input).includes(contact.value));
      return Response.json(snapshot);
    });
    assert.equal((await monid.lookupProvider(provider, contact, {}, async () => {})).status, 'ambiguous');
    let candidates;
    assert.equal(firstProviderMatch(provider, contact, snapshot, 200, undefined, rows => { candidates = rows; }), null);
    assert.equal(candidates.length, 1);
    assert.match(candidates[0].name, /^Ada/);
  }
});

test('street searches submit a standalone address and retain household members as candidates', async () => {
  const contact = { type: 'address', value: '123 Fictional Lane' };
  const profile = { full_name: 'Ada Example' };
  for (const [provider, output, field] of [
    ['pdl', { status: 200, data: [profile] }, 'location_street_address'],
    ['datalegion', { matches: [{ person: profile }] }, 'locations.street_address'],
  ]) {
    const snapshot = { runId: 'fixture', status: 'COMPLETED', providerResponse: { httpStatus: 200 }, output };
    const monid = new Monid('test-key', async (_url, options) => {
      const { body } = JSON.parse(options.body).input;
      assert.deepEqual((body.query ?? body.es_query).term, { [field]: '123 fictional lane' });
      return Response.json(snapshot);
    });
    const service = new Enrichment({}, monid);
    assert.equal((await service.lookup(provider, contact, {}, async () => {})).status, 'ambiguous');
    let candidates;
    assert.equal(firstProviderMatch(provider, contact, snapshot, 200, undefined, rows => { candidates = rows; }), null);
    assert.equal(candidates[0].name, 'Ada Example');
  }
});

test('Monid distinguishes wallet credit exhaustion from spending-control blocks and surfaces 402s', async () => {
  const blocked = (controls) => new Monid('test-key', async () => Response.json({
    runId: 'run-1', status: 'BLOCKED', controls,
  }));
  await assert.rejects(
    blocked([{ controlType: 'WORKSPACE_WALLET_BALANCE' }]).lookupProvider('pdl', { type: 'email', value: 'ada@example.com' }, {}, async () => {}),
    { code: 'monid_insufficient_credits' },
  );
  await assert.rejects(
    blocked([{ controlType: 'DAILY_SPEND_CAP' }]).lookupProvider('pdl', { type: 'email', value: 'ada@example.com' }, {}, async () => {}),
    { code: 'monid_budget_blocked' },
  );
  const http402 = new Monid('test-key', async () => Response.json({
    runId: 'run-2', status: 'FAILED', providerResponse: { httpStatus: 402 },
  }));
  await assert.rejects(
    http402.lookupProvider('pdl', { type: 'email', value: 'ada@example.com' }, {}, async () => {}),
    { code: 'monid_http_402' },
  );
});

test('Enrichment preserves Retry-After delays and calls beforeRequest only for active provider requests', async () => {
  let beforeCalls = 0;
  const service = new Enrichment({ pearch: 'test-key' }, undefined, async () =>
    new Response('', { status: 429, headers: { 'Retry-After': '45' } }));
  // Unsupported and unconfigured lookups must not trigger beforeRequest.
  assert.deepEqual(
    await service.lookup('pearch', { type: 'phone', value: '+14155552671' }, {}, async () => {}, () => { beforeCalls++; }),
    { status: 'unsupported' },
  );
  assert.deepEqual(
    await service.lookup('sixtyfour', { type: 'email', value: 'ada@example.com' }, {}, async () => {}, () => { beforeCalls++; }),
    { status: 'not_configured' },
  );
  assert.equal(beforeCalls, 0);

  await assert.rejects(
    service.lookup('pearch', { type: 'email', value: 'ada@example.com' }, {}, async () => {}, () => { beforeCalls++; }),
    (err) => err.code === 'enrichment_http_429' && err.retryable === true && err.retryAfter === 45,
  );
  assert.equal(beforeCalls, 1);

  // Async beforeRequest hooks must finish before the provider request starts (direct and Monid).
  const events = [];
  const asyncDirect = new Enrichment({ pearch: 'test-key' }, undefined, async () => {
    events.push('fetch');
    return Response.json({ profile: { first_name: 'Ada', last_name: 'Lovelace' } });
  });
  await asyncDirect.lookup('pearch', { type: 'email', value: 'ada@example.com' }, {}, async () => {}, async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    events.push('hook');
  });
  assert.deepEqual(events, ['hook', 'fetch']);

  const monidEvents = [];
  const monid = new Monid('test-key', async () => {
    monidEvents.push('fetch');
    return Response.json({ runId: 'r1', status: 'COMPLETED', providerResponse: { httpStatus: 404 } });
  });
  await new Enrichment({}, monid).lookup('apollo', { type: 'email', value: 'ada@example.com' }, {}, async () => {}, async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    monidEvents.push('hook');
  });
  assert.deepEqual(monidEvents, ['hook', 'fetch']);
});
