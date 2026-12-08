import assert from 'node:assert/strict';
import test from 'node:test';
import { lookupCharge } from '../src/scoring/cost-receipt.js';
import { lookupCost } from '../src/scoring/pricing.js';

test('billing receipts use documented fields and preserve zero charges', () => {
  const headers = new Headers();
  const monid = new URL('https://api.monid.ai/v1/runs/example');
  const terminal = { status: 'COMPLETED', cost: { value: 0, currency: 'USD' }, price: { value: 0.04, currency: 'USD' } };
  assert.deepEqual(lookupCharge(monid, headers, terminal), { unit: 'usd', amount: 0 });
  assert.equal(lookupCharge(monid, headers, { ...terminal, status: 'RUNNING' }), null);
  assert.equal(lookupCharge(monid, headers, { ...terminal, cost: { value: 1, currency: 'EUR' } }), null);

  const orbit = new URL('https://api.orbitsearch.com/v3/search/example');
  assert.equal(lookupCharge(orbit, headers, { billing: { status: 'open', consumedCredits: 0.5 } }).pending, true);
  assert.deepEqual(lookupCharge(orbit, headers, { billing: { status: 'settled', consumedCredits: 0.5 } }), {
    unit: 'credits', amount: 0.5, pending: false,
  });

  const sixtyfour = new URL('https://api.sixtyfour.ai/job-status/example');
  assert.deepEqual(lookupCharge(sixtyfour, headers, { status: 'completed', charge_credits: 0.5, cost_cents: 12 }), {
    unit: 'credits', amount: 0.5,
  });
});

test('settled receipts take precedence over estimates, including zero-cost matches', () => {
  const billed = lookupCost('apollo', 'matched', { unit: 'usd', amount: 0.026 }, { matched: 0.02 });
  assert.equal(billed.cost, 0.026);
  assert.equal(billed.costDetail.kind, 'billed');
  const apollo = lookupCost('apollo', 'matched', { unit: 'usd', amount: 0 }, undefined);
  assert.equal(apollo.cost, 0);
  assert.equal(apollo.costDetail.kind, 'billed');
  assert.equal(lookupCost('apollo', 'no_match', { unit: 'usd', amount: 0 }, undefined).cost, 0);
  assert.equal(lookupCost('orbit', 'matched', { unit: 'credits', amount: 0.5 }, undefined).cost, 0.005);
  assert.equal(lookupCost('orbit', 'matched', { unit: 'credits', amount: 1 }, undefined).cost, 0.01);
  const pending = lookupCost('orbit', 'matched', { unit: 'credits', amount: 0.5, pending: true }, undefined);
  assert.equal(pending.cost, 0.005);
  assert.equal(pending.costDetail.kind, 'estimate');
  assert.equal(pending.costDetail.credits, 0.5);
  const facePending = lookupCost('orbit', 'matched', { unit: 'credits', amount: 10.5, pending: true }, undefined, 'face');
  assert.equal(facePending.cost, 0.105);
  assert.equal(facePending.costDetail.credits, 10.5);
  const credits = lookupCost('sixtyfour', 'matched', { unit: 'credits', amount: 0.5 }, undefined);
  assert.equal(credits.cost, 0.15);
  assert.equal(credits.costDetail.credits, 0.5);
  assert.equal(lookupCost('sixtyfour', 'matched', { unit: 'credits', amount: 0 }, undefined).cost, 0);
  assert.equal(lookupCost('pearch', 'matched', undefined, undefined).cost, 0.21);
  assert.equal(lookupCost('pearch', 'incomplete', undefined, undefined).cost, null);
  // Monid exposed USD rates for all 5 Monid-routed providers:
  assert.equal(lookupCost('apollo', 'matched', undefined, undefined).cost, 0.026);
  assert.equal(lookupCost('apollo', 'matched', undefined, undefined, 'description').cost, 0);
  assert.equal(lookupCost('hunterio', 'matched', undefined, undefined).cost, 0.0049);
  assert.equal(lookupCost('pdl', 'matched', undefined, undefined).cost, 0.28);
  assert.equal(lookupCost('datalegion', 'matched', undefined, undefined).cost, 0.01);
  assert.equal(lookupCost('datalegion', 'matched', undefined, undefined, 'address').cost, 0.05);
  assert.equal(lookupCost('contactout', 'matched', undefined, undefined).cost, 0.02);
});
